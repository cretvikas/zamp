// Stages 2 and 6 through the Gemini path, against a mocked client. No network, no key.
import { beforeEach, describe, expect, it, vi } from "vitest";

const generateContent = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = { generateContent };
  },
}));

const mailer = vi.hoisted(() => ({ sendMail: vi.fn(async () => ({ messageId: "<gmail-1>" })), createTransport: vi.fn() }));
vi.mock("nodemailer", () => ({ default: { createTransport: (o: unknown) => (mailer.createTransport(o), { sendMail: mailer.sendMail }) } }));

process.env.GEMINI_API_KEY = "test";
process.env.VG_SKIP_SEED = "1";

const { extractDocument } = await import("@/lib/server/extract");
const { assessRisk } = await import("@/lib/server/risk");
const { decide, riskFinding } = await import("@/lib/engine/decide");
const { renderDoc } = await import("@/lib/packs/render");
const { scenarioById } = await import("@/lib/packs/scenarios");

type Kind = "bank_proof" | "tax_doc" | "incorporation";
const reply = (o: unknown) => ({ text: typeof o === "string" ? o : JSON.stringify(o) });

async function pack() {
  const s = scenarioById("e5")!;
  const now = new Date();
  const docs = await Promise.all(Object.entries(s.docs(now)).map(async ([kind, spec]) => ({ ...(await renderDoc(spec)), kind: kind as Kind })));
  return { form: s.form, extractions: {}, findings: [], docs, now };
}
const flagged = {
  flag: true, score: 0.82, categories: ["document_reuse"],
  reasons: [{ signal: "Same stamp on two documents", evidence_ref: "bank_proof:page_1", confidence: 0.8 }],
};

beforeEach(() => generateContent.mockReset());

describe("extraction through Gemini", () => {
  it("sends the file and a JSON schema, and maps the reply", async () => {
    generateContent.mockResolvedValue(reply({
      detected_type: "bank_letter", legible: true, overall_confidence: 0.93,
      fields: [{ name: "holderName", value: "Agarwal Trading Company Pvt Ltd", confidence: 0.9 }],
    }));
    const { docs } = await pack();
    const ex = await extractDocument(docs.find((d) => d.kind === "bank_proof")!);
    expect(ex).toMatchObject({ detectedType: "bank_letter", simulated: false, engine: "gemini-3.5-flash-lite" });
    expect(ex.fields.holderName.value).toBe("Agarwal Trading Company Pvt Ltd");
    expect(ex.fields.accountNumber).toEqual({ value: null, confidence: 0 });
    const call = generateContent.mock.calls[0][0];
    expect(call.contents[0].parts[0].inlineData.mimeType).toBe("application/pdf");
    expect(call.config.responseJsonSchema.$schema).toBeUndefined();
    expect(call.config.responseJsonSchema.properties.detected_type).toBeDefined();
  });

  it("falls back to the labelled local reader when Gemini blocks the response", async () => {
    generateContent.mockResolvedValue({ text: "", candidates: [{ finishReason: "SAFETY" }] });
    const { docs } = await pack();
    const ex = await extractDocument(docs[0]);
    expect(ex.simulated).toBe(true);
    expect(ex.note).toMatch(/SAFETY/);
  });
});

describe("risk read through Gemini", () => {
  it("attaches stamp crops to the model's own reason without changing its score", async () => {
    generateContent.mockResolvedValue(reply(flagged));
    const risk = await assessRisk(await pack());
    expect(risk).toMatchObject({ flag: true, score: 0.82, simulated: false });
    expect(risk.reasons).toHaveLength(1);
    expect(risk.reasons[0].crops).toHaveLength(2);
  });

  it("a reused stamp the model missed still holds the vendor (E5)", async () => {
    generateContent.mockResolvedValue(reply({ flag: false, score: 0.15, categories: ["contact_signal"], reasons: [{ signal: "Free email", evidence_ref: "form", confidence: 0.8 }] }));
    const risk = await assessRisk(await pack());
    expect(risk.reasons).toHaveLength(2);
    expect(risk.reasons[1].crops).toHaveLength(2);
    expect(risk).toMatchObject({ score: 0.78, flag: true });
    expect(risk.categories).toContain("document_reuse");
  });

  it("without a reused stamp the score stays the model's", async () => {
    generateContent.mockResolvedValue(reply({ flag: false, score: 0.3, categories: [], reasons: [{ signal: "New company", evidence_ref: "form", confidence: 0.5 }] }));
    const risk = await assessRisk({ ...(await pack()), docs: [] });
    expect(risk).toMatchObject({ score: 0.3, flag: false });
  });

  it("a lone free-email signal cannot hold a vendor, however high the model scores it", async () => {
    generateContent.mockResolvedValue(reply({
      flag: true, score: 0.75, categories: ["contact_signal"],
      reasons: [{ signal: "Free-email domain used for a corporate vendor entity", evidence_ref: "form", confidence: 0.85 }],
    }));
    const ctx = await pack();
    const risk = await assessRisk({ ...ctx, docs: [] });
    expect(risk).toMatchObject({ score: 0.75, flag: false });
    expect(risk.note).toMatch(/contact signals alone/);
    const f = riskFinding(risk);
    expect(f.outcome).toBe("pass");
    expect(f.internal).toMatch(/0\.75/);
  });

  it("two contact signals together still cannot hold a vendor (the happy path with a real gmail address)", async () => {
    generateContent.mockResolvedValue(reply({
      flag: true, score: 0.65, categories: ["contact_signal"],
      reasons: [
        { signal: "Vendor is using a free, personal email domain (gmail.com)", evidence_ref: "form", confidence: 0.85 },
        { signal: "Contact person listed in the form does not appear in the documents", evidence_ref: "incorporation:page_1", confidence: 0.75 },
      ],
    }));
    const risk = await assessRisk({ ...(await pack()), docs: [] });
    expect(risk).toMatchObject({ score: 0.65, flag: false });
    expect(riskFinding(risk).outcome).toBe("pass");
  });

  it("the prompt says a contact name missing from the documents is normal", async () => {
    generateContent.mockResolvedValue(reply({ flag: false, score: 0.1, categories: [], reasons: [] }));
    await assessRisk({ ...(await pack()), docs: [] });
    expect(generateContent.mock.calls.at(-1)![0].config.systemInstruction).toMatch(/do not name the contact person/);
  });

  it("a contact signal backed by a second reason still holds", async () => {
    generateContent.mockResolvedValue(reply({
      flag: true, score: 0.7, categories: ["contact_signal", "narrative_inconsistency"],
      reasons: [{ signal: "Free email", evidence_ref: "form", confidence: 0.8 }, { signal: "Incorporated 11 days ago", evidence_ref: "incorporation:page_1", confidence: 0.7 }],
    }));
    expect((await assessRisk({ ...(await pack()), docs: [] })).flag).toBe(true);
  });

  it("in demo mode the risk read is told the documents are synthetic templates, and only then", async () => {
    generateContent.mockResolvedValue(reply(flagged));
    process.env.DEMO_TOOLS = "true";
    process.env.RESEND_API_KEY = "test";
    try {
      await assessRisk({ ...(await pack()), docs: [] });
      expect(generateContent.mock.calls[0][0].config.systemInstruction).toMatch(/synthetic test file/);
      delete process.env.DEMO_TOOLS;
      await assessRisk({ ...(await pack()), docs: [] });
      expect(generateContent.mock.calls[1][0].config.systemInstruction).not.toMatch(/synthetic test file/);
    } finally {
      delete process.env.DEMO_TOOLS;
      delete process.env.RESEND_API_KEY;
    }
  });

  it("the threshold is ours: the model's own flag field cannot raise or clear a hold", async () => {
    const noDocs = { ...(await pack()), docs: [] };
    generateContent.mockResolvedValue(reply({ ...flagged, flag: true, score: 0.3 }));
    expect((await assessRisk(noDocs)).flag).toBe(false);
    generateContent.mockResolvedValue(reply({ ...flagged, flag: false, score: 0.9 }));
    expect((await assessRisk(noDocs)).flag).toBe(true);
  });

  it("a malformed reply is retried once, then treated as no flag with a logged error", async () => {
    generateContent.mockResolvedValue(reply("not json"));
    const risk = await assessRisk(await pack());
    expect(generateContent).toHaveBeenCalledTimes(2);
    expect(risk).toMatchObject({ flag: false, score: 0 });
    expect(risk.error).toBeTruthy();
    expect(decide([riskFinding(risk)]).status).toBe("approved");
  });

  it("an outage does not pass a submission clean: the labelled heuristic reads it instead", async () => {
    generateContent.mockResolvedValue({ text: "", candidates: [{ finishReason: "OTHER" }] });
    const risk = await assessRisk(await pack());
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(risk).toMatchObject({ score: 0.58, simulated: true, model: "local-heuristic-v1" });
    expect(risk.reasons[0].crops).toHaveLength(2);
    expect(risk.error).toMatch(/OTHER/);
  });

  it("what the rules already reported is handed to the model, so it is not scored twice", async () => {
    generateContent.mockResolvedValue(reply(flagged));
    const ctx = await pack();
    await assessRisk({ ...ctx, findings: [{ ruleId: "R12", title: "t", outcome: "fix", internal: "Account is held by R. Sharma" }] });
    const parts = generateContent.mock.calls[0][0].contents[0].parts;
    expect(parts[parts.length - 1].text).toMatch(/already_reported[\s\S]*R\. Sharma/);
  });

  it("waits out a short rate limit but never a daily one", async () => {
    const { shortRetryDelay } = await import("@/lib/server/llm");
    expect(shortRetryDelay("Please retry in 23.4s.")).toBe(23.4);
    expect(shortRetryDelay('{"retryDelay": "12s"}')).toBe(12);
    expect(shortRetryDelay("retry in 14h25m44.3s")).toBeNull();
    expect(shortRetryDelay('{"retryDelay": "51944s"}')).toBeNull();
    expect(shortRetryDelay("quota")).toBeNull();
  });

  it("provider errors reach the admin as a short sentence", async () => {
    const { shortError } = await import("@/lib/server/llm");
    expect(shortError(new Error('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}'))).toBe("quota used up (429)");
  });

  it("a malformed first reply can still succeed on the retry", async () => {
    generateContent.mockResolvedValueOnce(reply("{bad")).mockResolvedValueOnce(reply(flagged));
    expect((await assessRisk(await pack())).flag).toBe(true);
  });
});

describe("email through Gmail", () => {
  it("sends from the Gmail address, honours the redirect, and strips spaces from the App Password", async () => {
    const { deliver, emailIsReal } = await import("@/lib/server/comms");
    expect(emailIsReal()).toBe(false);
    process.env.GMAIL_USER = "sender@gmail.test";
    process.env.GMAIL_APP_PASSWORD = "abcd efgh ijkl mnop";
    process.env.EMAIL_REDIRECT_TO = "inbox@gmail.test";
    try {
      expect(emailIsReal()).toBe(true);
      const out = await deliver("vendor@vendor.example", { subject: "s", body: "b", ctaUrl: "http://x/y", ctaLabel: "Go" });
      expect(out).toMatchObject({ id: "<gmail-1>", state: "sent", simulated: false });
      expect(mailer.createTransport.mock.calls[0][0]).toMatchObject({ auth: { user: "sender@gmail.test", pass: "abcdefghijklmnop" } });
      const sent = (mailer.sendMail.mock.calls as unknown as [Record<string, string>][])[0][0];
      expect(sent).toMatchObject({ from: "VendorGate <sender@gmail.test>", to: "inbox@gmail.test" });
      expect(sent.text).toMatch(/addressed to vendor@vendor\.example[\s\S]*http:\/\/x\/y/);
    } finally {
      delete process.env.GMAIL_USER;
      delete process.env.GMAIL_APP_PASSWORD;
      delete process.env.EMAIL_REDIRECT_TO;
    }
  });

  it("a reviewer's own address gets real mail, and a fictional vendor stays in the Demo inbox", async () => {
    const { deliver, goesToDemoInbox } = await import("@/lib/server/comms");
    process.env.GMAIL_USER = "sender@gmail.test";
    process.env.GMAIL_APP_PASSWORD = "abcdefghijklmnop";
    mailer.sendMail.mockClear();
    try {
      expect(await deliver("priya@shreeganeshpack.example", { subject: "s", body: "b" })).toMatchObject({ simulated: true });
      expect(mailer.sendMail).not.toHaveBeenCalled();
      expect(goesToDemoInbox("reviewer@company.test")).toBe(false);
      expect(await deliver("reviewer@company.test", { subject: "s", body: "b" })).toMatchObject({ simulated: false });
      expect((mailer.sendMail.mock.calls as unknown as [Record<string, string>][])[0][0].to).toBe("reviewer@company.test");
    } finally {
      delete process.env.GMAIL_USER;
      delete process.env.GMAIL_APP_PASSWORD;
    }
  });

  it("no redirect note appears on mail going to the real address", async () => {
    const { deliver } = await import("@/lib/server/comms");
    process.env.GMAIL_USER = "sender@gmail.test";
    process.env.GMAIL_APP_PASSWORD = "abcdefghijklmnop";
    mailer.sendMail.mockClear();
    try {
      await deliver("reviewer@company.test", { subject: "s", body: "b" });
      expect((mailer.sendMail.mock.calls as unknown as [Record<string, string>][])[0][0].text).not.toMatch(/redirect/i);
    } finally {
      delete process.env.GMAIL_USER;
      delete process.env.GMAIL_APP_PASSWORD;
    }
  });

  it("a reminder is sent as a reply in the original thread", async () => {
    const { deliver } = await import("@/lib/server/comms");
    process.env.GMAIL_USER = "sender@gmail.test";
    process.env.GMAIL_APP_PASSWORD = "abcdefghijklmnop";
    mailer.sendMail.mockClear();
    try {
      await deliver("reviewer@company.test", { subject: "Re: Your link", body: "b", inReplyTo: "<orig-1@gmail.com>" });
      expect((mailer.sendMail.mock.calls as unknown as [Record<string, unknown>][])[0][0]).toMatchObject({ inReplyTo: "<orig-1@gmail.com>", references: ["<orig-1@gmail.com>"] });
    } finally {
      delete process.env.GMAIL_USER;
      delete process.env.GMAIL_APP_PASSWORD;
    }
  });
});
