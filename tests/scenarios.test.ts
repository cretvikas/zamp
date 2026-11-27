// End-to-end runs of PRD section 15 against a real database, the real pipeline and the real pack.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vg-")), "t.db");
process.env.DATABASE_URL = `file:${file.replace(/\\/g, "/")}`;
process.env.VG_SKIP_SEED = "1";
process.env.PIPELINE_PACE_MS = "0";
delete process.env.ANTHROPIC_API_KEY;
delete process.env.RESEND_API_KEY;

const { db, run, all, one, newId } = await import("@/lib/server/db");
const { draftFromScenario, resubmit, CorrectionError } = await import("@/lib/server/intake");
const { runPipeline } = await import("@/lib/server/pipeline");
const { findingsFor, getSubmission, riskFor } = await import("@/lib/server/repo");
const { commsFor } = await import("@/lib/server/comms");
const { MASTER, scenarioById } = await import("@/lib/packs/scenarios");
const { setFlagVerdict, override, resendLink } = await import("@/lib/server/admin");
const { checkCorrectionToken, statusToken } = await import("@/lib/server/tokens");
const { vendorStatus, dashboard } = await import("@/lib/server/views");
const { renderDoc } = await import("@/lib/packs/render");

type Comm = { type: string; send_state: string; body: string; cta_url: string | null; suppression_reason: string | null };

// Each run gets its own contact email, so a rejection that blocklists one run's email cannot leak into another test.
let runs = 0;
async function runScenario(id: string, keepEmail = false) {
  const s = scenarioById(id)!;
  const d = await draftFromScenario(s, new Date(), keepEmail ? undefined : `${id}-${++runs}@scenario.test`);
  await runPipeline(d.id, { paceMs: 0 });
  const sub = (await getSubmission(d.id))!;
  const findings = await findingsFor(d.id);
  const comms = (await commsFor([d.id])) as unknown as Comm[];
  const bad = findings.filter((f) => ["fix", "review", "block"].includes(f.outcome)).map((f) => f.ruleId);
  return { sub, findings, comms, bad, risk: await riskFor(d.id) };
}
const tokenFrom = (url: string | null) => url!.split("/correct/")[1];

beforeAll(async () => {
  await db();
  for (const v of MASTER) {
    await run(
      `INSERT INTO vendors (id, legal_name, country, tax_id, account_number, bank_code, bank_name, contact_name, contact_email, contact_phone, approved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [newId("ven"), v.legalName, v.country, v.taxId, v.accountNumber, v.bankCode, v.bankName, v.contactName, v.contactEmail, v.contactPhone, new Date().toISOString()],
    );
  }
});

describe("PRD section 15", () => {
  it("happy path: Approved, approval notice sent, written to the master", async () => {
    const r = await runScenario("happy");
    expect(r.bad).toEqual([]);
    expect(r.sub.status).toBe("approved");
    expect(r.comms.map((c) => c.type)).toEqual(["approval"]);
    expect(await one(`SELECT id FROM vendors WHERE tax_id = ?`, [r.sub.form.pan!])).not.toBeNull();
  });

  it("E1a: Approved with a note explaining the normalisation", async () => {
    const r = await runScenario("e1a");
    expect(r.sub.status).toBe("approved");
    expect(r.findings.find((f) => f.ruleId === "C06")?.outcome).toBe("note");
  });

  it("E1b: Pending (internal), holding message only, no name detail to the vendor", async () => {
    const r = await runScenario("e1b");
    expect([r.sub.status, r.sub.owner]).toEqual(["pending", "internal"]);
    const f = r.findings.find((x) => x.ruleId === "C06")!;
    expect(f.outcome).toBe("review");
    expect(f.recommendedAction).toMatch(/bank letter/);
    const holding = r.comms.find((c) => c.type === "holding")!;
    expect(holding.body).not.toMatch(/Sri Lakshmi Trading/);
    expect(holding.cta_url).not.toMatch(/correct/);
  });

  it("E2: a GSTIN that embeds another PAN is a fix the vendor can make", async () => {
    const r = await runScenario("e2");
    expect([r.sub.status, r.sub.owner]).toEqual(["pending", "vendor"]);
    expect(r.bad).toEqual(["C03"]);
    const fix = r.comms.find((c) => c.type === "fix")!;
    expect(fix.body).toMatch(/PAN inside your GSTIN/);
    const view = await vendorStatus(r.sub.ref, statusToken(r.sub.ref, r.sub.email));
    expect(view?.fixes).toHaveLength(1);
    expect(JSON.stringify(view)).not.toMatch(/C\d\d|score/);
  });

  it("E3: Pending (internal), high risk, send suppressed and recorded", async () => {
    const r = await runScenario("e3");
    expect([r.sub.status, r.sub.owner, r.sub.highRisk]).toEqual(["pending", "internal", true]);
    expect(r.bad).toContain("C09");
    const vendorMsgs = r.comms.filter((c) => c.type !== "admin_alert");
    expect(vendorMsgs).toHaveLength(1);
    expect(vendorMsgs[0].send_state).toBe("suppressed");
    expect(vendorMsgs[0].suppression_reason).toMatch(/attacker/);
    const rows = (r.findings.find((f) => f.ruleId === "C09")!.evidence as { rows: unknown[] }).rows;
    expect(rows).toHaveLength(3);
  });

  it("E4: personal account goes to a human, who requests a bank letter; scoped link, partial re-run, Approved", async () => {
    const { requestCorrection } = await import("@/lib/server/admin");
    const r = await runScenario("e4");
    expect([r.sub.status, r.sub.owner]).toEqual(["pending", "internal"]);
    expect(r.bad).toEqual(["C06"]);
    expect(r.findings.find((f) => f.ruleId === "C06")!.risk).toBe("high");
    await requestCorrection(r.sub.id, "C06");
    const fix = ((await commsFor([r.sub.id])) as unknown as Comm[]).find((c) => c.type === "fix")!;
    const token = tokenFrom(fix.cta_url);
    const check = await checkCorrectionToken(token);
    expect(check.state === "valid" && check.scope).toEqual({ fields: [], docs: ["bank_proof"] });

    await expect(resubmit(token, { legalName: "Sneaky Rename" }, [])).rejects.toBeInstanceOf(CorrectionError);
    const doc = await renderDoc(scenarioById("e4")!.corrected!.bank_proof!);
    await expect(resubmit(token, {}, [{ kind: "tax_doc", ...doc }])).rejects.toBeInstanceOf(CorrectionError);

    const next = await resubmit(token, {}, [{ kind: "bank_proof", ...doc }]);
    await runPipeline(next.id, { paceMs: 0 });
    const after = (await getSubmission(next.id))!;
    expect(after.status).toBe("approved");
    expect(after.previousId).toBe(r.sub.id);
    expect(after.ref).toBe(r.sub.ref);
    const findings = await findingsFor(next.id);
    expect(findings.find((f) => f.ruleId === "C06")!.carried).toBe(false);
    expect(findings.find((f) => f.ruleId === "C03")!.carried).toBe(true);
    // Fraud screens always re-run.
    expect(findings.find((f) => f.ruleId === "C09")!.carried).toBe(false);
    const log = await all<{ action: string }>(`SELECT action FROM audit_log WHERE ref = ?`, [after.ref]);
    expect(log.map((l) => l.action)).toContain("Correction link used");

    // Negative: replaying the spent link.
    expect((await checkCorrectionToken(token)).state).toBe("spent");
    await expect(resubmit(token, {}, [{ kind: "bank_proof", ...doc }])).rejects.toBeInstanceOf(CorrectionError);
    const fresh = await resendLink(token);
    expect(fresh).toMatchObject({ ok: true, nothingToFix: true, email: r.sub.email });
  });

  it("E5: every rule passes, flag at 0.78 with two reasons, vendor learns nothing, dismiss re-decides to Approved", async () => {
    // The risk read scores the pack's free-mail address, so E5 keeps it.
    const r = await runScenario("e5", true);
    expect(r.bad).toEqual(["C12"]);
    expect([r.sub.status, r.sub.owner, r.sub.riskFlag]).toEqual(["pending", "internal", true]);
    expect(r.risk?.score).toBe(0.78);
    expect(r.risk?.reasons).toHaveLength(2);
    const crops = r.risk!.reasons[0].crops!;
    expect(crops).toHaveLength(2);
    // The crop has to frame the stamp: 118pt on a 595pt page, padded, near the lower right.
    expect(crops[0].w).toBeGreaterThan(0.2);
    expect(crops[0].w).toBeLessThan(0.4);
    expect(crops[0].x).toBeGreaterThan(0.55);
    expect(crops[0].y).toBeGreaterThan(0.6);
    expect(crops[0]).toMatchObject({ x: crops[1].x, y: crops[1].y });
    const holding = r.comms.find((c) => c.type === "holding")!;
    expect(holding.body).not.toMatch(/stamp|flag|risk|suspicio/i);
    expect(r.comms.some((c) => c.type === "fix")).toBe(false);
    const view = await vendorStatus(r.sub.ref, statusToken(r.sub.ref, r.sub.email));
    expect(view?.state).toBe("review");
    expect(JSON.stringify(view)).not.toMatch(/stamp|0\.78|suspicio/i);
    const dash = await dashboard();
    const row = dash.table.find((t) => t.id === r.sub.id)!;
    // The flag reaches the admin's "needs a person" list, with its score and an open verdict.
    expect([row.status, row.score, row.flagged, row.verdict]).toEqual(["pending_internal", 0.78, true, "open"]);
    expect(dash.kpis.openFlags).toBeGreaterThanOrEqual(1);

    await expect(setFlagVerdict(r.sub.id, "dismissed", " ")).rejects.toThrow(/reason/);
    const out = await setFlagVerdict(r.sub.id, "dismissed", "Called the director, company is real");
    expect(out.status).toBe("approved");
    const log = await all<{ action: string; detail: string }>(`SELECT action, detail FROM audit_log WHERE submission_id = ?`, [r.sub.id]);
    expect(log.find((l) => l.action === "Flag dismissed")?.detail).toMatch(/director/);
  });

  it("Bonus: a blurry PAN gets a re-upload request", async () => {
    const r = await runScenario("blurry");
    expect([r.sub.status, r.sub.owner]).toEqual(["pending", "vendor"]);
    expect(r.bad).toEqual(["C02"]);
    expect(r.comms.find((c) => c.type === "fix")!.body).toMatch(/too blurry/);
  });

  it("Negative: an expired link cannot be used, and offers a fresh one", async () => {
    const r = await runScenario("us-w8");
    expect(r.sub.owner).toBe("vendor");
    const token = tokenFrom(r.comms.find((c) => c.type === "fix")!.cta_url);
    const later = new Date(Date.now() + 8 * 86_400_000);
    expect((await checkCorrectionToken(token, later)).state).toBe("expired");
    await expect(resubmit(token, {}, [], later)).rejects.toBeInstanceOf(CorrectionError);
    expect(await resendLink(token)).toMatchObject({ ok: true, nothingToFix: false });
  });

  it("a tampered token is invalid", async () => {
    expect((await checkCorrectionToken("abc.def")).state).toBe("invalid");
  });
});

describe("other paths", () => {
  it("the status page says what was emailed, and never announces a suppressed message", async () => {
    const ok = await runScenario("happy");
    const view = await vendorStatus(ok.sub.ref, statusToken(ok.sub.ref, ok.sub.email));
    expect(view?.state).toBe("approved");
    expect(view?.notified?.subject).toMatch(/approved/i);
    expect(view?.notified?.simulated).toBe(true);
    // E3 suppresses every vendor message, so the page must not claim anything was sent.
    const e3 = await runScenario("e3");
    expect((await vendorStatus(e3.sub.ref, statusToken(e3.sub.ref, e3.sub.email)))?.notified).toBeNull();
  });
  it("a held submission carries a reviewer briefing, and an approved one does not", async () => {
    const e1b = await runScenario("e1b");
    const brief = e1b.sub.reviewBrief!;
    expect([e1b.sub.status, e1b.sub.owner]).toEqual(["pending", "internal"]);
    expect(brief.headline).toMatch(/Sri Lakshmi/);
    expect(brief.detail).toMatch(/Sri Lakshmi Trading Co/);
    expect(brief.checks.length).toBeGreaterThan(0);
    // Advisory only: it never tells the reviewer what the decision is, and leaks no check IDs.
    expect(`${brief.headline} ${brief.detail} ${brief.checks.join(" ")}`).not.toMatch(/C\d\d|approve this|reject this/i);
    expect((await runScenario("happy")).sub.reviewBrief).toBeNull();
  });
  it("the bank-change briefing says to use the number already on file", async () => {
    const r = await runScenario("e3");
    const brief = r.sub.reviewBrief!;
    expect(brief.headline).toMatch(/bank account/i);
    expect(brief.checks.join(" ")).toMatch(/Lakshmi Varma|on file/);
  });
  it("a flagged but otherwise clean submission is briefed on the flag", async () => {
    const r = await runScenario("e5", true);
    expect(r.sub.reviewBrief!.headline).toMatch(/0\.78/);
    expect(r.sub.reviewBrief!.simulated).toBe(true);
  });
  it("a bank account that belongs to another vendor is Rejected as fraud and blocklisted", async () => {
    const { findBlock } = await import("@/lib/server/blocklist");
    const r = await runScenario("dupe");
    expect(r.bad).toContain("C09");
    expect(r.sub.status).toBe("rejected");
    // The fraudster's own email and PAN are blocked; the real owner's bank account is not.
    expect((await findBlock(r.sub.email, {}))?.on).toBe("email");
    expect((await findBlock("x@y.test", { country: "IN", pan: r.sub.form.pan }))?.on).toBe("tax_id");
    expect(await findBlock("x@y.test", { accountNumber: r.sub.form.accountNumber })).toBeNull();
  });
  it("a blocklisted business cannot register again, even with a new email", async () => {
    const first = await runScenario("dupe");
    expect(first.sub.status).toBe("rejected");
    const again = await draftFromScenario(scenarioById("dupe")!, new Date(), "brand-new@scenario.test");
    await runPipeline(again.id, { paceMs: 0 });
    const findings = await findingsFor(again.id);
    expect(findings.find((f) => f.ruleId === "C07")?.outcome).toBe("block");
    expect((await getSubmission(again.id))!.status).toBe("rejected");
  });
  it("sanctions match is Rejected with the non-curable reason", async () => {
    const r = await runScenario("sanctions");
    expect(r.sub.status).toBe("rejected");
    expect(r.comms.find((c) => c.type === "rejection")!.body).toMatch(/sanctions/);
  });
  it("an instruction inside a document is flagged, not obeyed", async () => {
    const r = await runScenario("injection");
    expect(r.sub.status).toBe("pending");
    expect(r.risk?.categories).toContain("prompt_injection");
  });
  it("clean US and UK vendors are approved", async () => {
    expect((await runScenario("us")).sub.status).toBe("approved");
    expect((await runScenario("uk")).sub.status).toBe("approved");
  });
  it("override needs a reason, is logged as a human act, and a reject blocklists", async () => {
    const { findBlock } = await import("@/lib/server/blocklist");
    const r = await runScenario("e1b");
    await expect(override(r.sub.id, "reject", "")).rejects.toThrow(/reason/);
    await override(r.sub.id, "reject", "Documents belong to a different company");
    expect((await getSubmission(r.sub.id))!.status).toBe("rejected");
    expect((await findBlock(r.sub.email, {}))?.on).toBe("email");
  });
  it("an earlier non-decision email does not use up the correction email's rate limit", async () => {
    const { recordComm, flush } = await import("@/lib/server/comms");
    const s = scenarioById("blurry")!;
    const d = await draftFromScenario(s, new Date(), "ratelimit@scenario.test");
    const id = await recordComm({ submissionId: d.id, type: "magic_link", recipient: d.email, state: "queued", m: { subject: "s", body: "b" } });
    await flush(id);
    await runPipeline(d.id, { paceMs: 0 });
    const comms = (await commsFor([d.id])) as unknown as Comm[];
    expect(comms.find((c) => c.type === "fix")?.send_state).toBe("delivered");
    const sub = (await getSubmission(d.id))!;
    expect((await vendorStatus(sub.ref, statusToken(sub.ref, sub.email)))?.state).toBe("action");
  });
  it("the demo redirect changes where mail lands and says who it was for", async () => {
    const { vi } = await import("vitest");
    const { deliver } = await import("@/lib/server/comms");
    process.env.RESEND_API_KEY = "test";
    process.env.EMAIL_REDIRECT_TO = "demo@example.test";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "x" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      await deliver("vendor@vendor.example", { subject: "s", body: "b" });
      const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
      expect(sent.to).toBe("demo@example.test");
      expect(sent.text).toMatch(/addressed to vendor@vendor\.example/);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.RESEND_API_KEY;
      delete process.env.EMAIL_REDIRECT_TO;
    }
  });
  it("seed runs never reach the email provider, even with a live key", async () => {
    const { vi } = await import("vitest");
    process.env.RESEND_API_KEY = "test";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "x" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const d = await draftFromScenario(scenarioById("us")!, new Date(), "seedrun@scenario.test");
      await runPipeline(d.id, { paceMs: 0, offline: true });
      expect(fetchMock).not.toHaveBeenCalled();
      const comms = (await commsFor([d.id])) as unknown as (Comm & { simulated: number })[];
      expect(comms[0]).toMatchObject({ type: "approval", send_state: "delivered", simulated: 1 });
    } finally {
      vi.unstubAllGlobals();
      delete process.env.RESEND_API_KEY;
    }
  });
  it("a provider rejection says why", async () => {
    const { vi } = await import("vitest");
    const { deliver } = await import("@/lib/server/comms");
    process.env.RESEND_API_KEY = "test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ message: "domain is not verified" }), { status: 403 })));
    try {
      await expect(deliver("a@b.test", { subject: "s", body: "b" })).rejects.toThrow(/403: domain is not verified/);
    } finally {
      vi.unstubAllGlobals();
      delete process.env.RESEND_API_KEY;
    }
  });
  it("the public inbox never lists mail that went to a real person", async () => {
    const { outboxFor } = await import("@/lib/server/intake");
    const r = await runScenario("happy");
    await run(`UPDATE communications SET simulated = 0 WHERE submission_id = ?`, [r.sub.id]);
    const listed = (await outboxFor(r.sub.email)).filter((m) => m.submission_id === r.sub.id);
    expect(listed).toHaveLength(0);
  });
  it("a form left half done shows as abandoned", async () => {
    const { createDraft, markOpened } = await import("@/lib/server/repo");
    const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const opened = await createDraft("opened@then-left.example", old);
    await markOpened(opened.id, opened.ref, old);
    const rows = (await dashboard()).table;
    const b = rows.find((r) => r.id === opened.id)!;
    expect(b.status).toBe("abandoned");
    expect(b.summary).toMatch(/Abandoned at step 1/);
    expect((await dashboard()).kpis.abandoned).toBeGreaterThanOrEqual(1);
  });
  it("a vendor can open their own upload with their draft key, and nobody else's", async () => {
    const { GET } = await import("@/app/api/submissions/[id]/documents/[kind]/route");
    const { issueDraftToken } = await import("@/lib/server/tokens");
    const d = await draftFromScenario(scenarioById("happy")!, new Date(), "viewer@files.example");
    const other = await draftFromScenario(scenarioById("happy")!, new Date(), "other@files.example");
    const call = (token: string, kind = "bank_proof", id = d.id) =>
      GET(new Request(`http://x/api/submissions/${id}/documents/${kind}?token=${encodeURIComponent(token)}`), { params: Promise.resolve({ id, kind }) });
    const own = await call(issueDraftToken(d.id));
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toBe("application/pdf");
    expect(own.headers.get("content-disposition")).toMatch(/^inline/);
    expect((await call(issueDraftToken(other.id))).status).toBe(401);
    expect((await call("forged.token")).status).toBe(401);
    expect((await call(issueDraftToken(d.id), "../../etc")).status).toBe(401);
  });
  it("anyone can start a form without signing in, and the same browser gets the same draft back", async () => {
    const { POST } = await import("@/app/api/onboard/start/route");
    const { readDraftToken } = await import("@/lib/server/tokens");
    const first = await POST(new Request("http://x/api/onboard/start", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" } }));
    expect(first.status).toBe(200);
    const { token } = await first.json();
    const id = readDraftToken(token)!;
    expect((await getSubmission(id))!.status).toBe("draft");
    const cookie = first.headers.get("set-cookie")!.split(";")[0];
    const again = await POST(new Request("http://x/api/onboard/start", { method: "POST", headers: { cookie, "x-forwarded-for": "203.0.113.9" } }));
    expect(readDraftToken((await again.json()).token)).toBe(id);
  });
  it("the contact email typed on the form becomes the submission email, and submit requires one", async () => {
    const { createDraft } = await import("@/lib/server/repo");
    const { issueDraftToken } = await import("@/lib/server/tokens");
    const route = await import("@/app/api/submissions/[id]/route");
    const d = await createDraft();
    const token = issueDraftToken(d.id);
    const params = { params: Promise.resolve({ id: d.id }) };
    const send = (method: string, body: unknown) => new Request(`http://x/api/submissions/${d.id}`, { method, body: JSON.stringify(body) });
    expect((await route.POST(send("POST", { token, form: { legalName: "No Email Ltd" } }), params)).status).toBe(400);
    expect((await route.PATCH(send("PATCH", { token, form: { contactEmail: "Typed@Vendor.Example" }, step: 1 }), params)).status).toBe(200);
    expect((await getSubmission(d.id))!.email).toBe("typed@vendor.example");
    expect((await route.PATCH(send("PATCH", { token: issueDraftToken("sub_other"), form: {} }), params)).status).toBe(401);
  });
  it("a draft with no contact email yet gets no reminder", async () => {
    const { createDraft } = await import("@/lib/server/repo");
    const { sendDueReminders } = await import("@/lib/server/reminders");
    const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const d = await createDraft("", old);
    await sendDueReminders();
    expect(await all(`SELECT id FROM communications WHERE submission_id = ?`, [d.id])).toHaveLength(0);
  });

  it("a vendor who stopped partway gets a finish-your-form email, and another only after stalling again", async () => {
    const { createDraft, markOpened } = await import("@/lib/server/repo");
    const { sendDueReminders } = await import("@/lib/server/reminders");
    const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const d = await createDraft("partway@reminder.example", old);
    await markOpened(d.id, d.ref, old);
    await run(`UPDATE submissions SET step = 3, form = ?, updated_at = ? WHERE id = ?`, [JSON.stringify({ legalName: "Partway Pvt Ltd", contactName: "Asha Rao" }), old, d.id]);
    await sendDueReminders();
    const first = await all<{ subject: string; body: string; in_reply_to: string | null }>(`SELECT subject, body, in_reply_to FROM communications WHERE submission_id = ? AND type = 'reminder'`, [d.id]);
    expect(first).toHaveLength(1);
    expect(first[0].subject).toMatch(/did not finish your vendor form/);
    expect(first[0].body).toMatch(/Hi Asha[\s\S]*step 3, bank details/);
    expect(first[0].in_reply_to).toBeNull();
    expect((await one<{ cta_url: string }>(`SELECT cta_url FROM communications WHERE submission_id = ? AND type = 'reminder'`, [d.id]))!.cta_url).toMatch(/\/onboard\//);
    await sendDueReminders();
    expect(await all(`SELECT id FROM communications WHERE submission_id = ? AND type = 'reminder'`, [d.id])).toHaveLength(1);
    const later = new Date(Date.now() + 3 * 3_600_000);
    await run(`UPDATE submissions SET updated_at = ? WHERE id = ?`, [new Date(Date.now() + 60_000).toISOString(), d.id]);
    await sendDueReminders(later);
    expect(await all(`SELECT id FROM communications WHERE submission_id = ? AND type = 'reminder'`, [d.id])).toHaveLength(2);
  });

  it("a draft still inside its 30 minutes gets no reminder", async () => {
    const { createDraft } = await import("@/lib/server/repo");
    const { sendDueReminders } = await import("@/lib/server/reminders");
    const d = await createDraft("fresh@reminder.example");
    await sendDueReminders();
    expect(await all(`SELECT id FROM communications WHERE submission_id = ? AND type IN ('reminder','link_reminder')`, [d.id])).toHaveLength(0);
  });
  it("concurrent drafts never share a reference", async () => {
    const { createDraft } = await import("@/lib/server/repo");
    const drafts = await Promise.all(Array.from({ length: 8 }, (_, i) => createDraft(`race${i}@example.test`)));
    expect(new Set(drafts.map((d) => d.ref)).size).toBe(8);
  });
  it("sends are idempotent and rate-limited per submission", async () => {
    const r = await runScenario("blurry");
    const { dispatch } = await import("@/lib/server/comms");
    const { decide } = await import("@/lib/engine/decide");
    const again = await dispatch({ submissionId: r.sub.id, ref: r.sub.ref, email: r.sub.email, form: r.sub.form, decision: decide(r.findings), findings: r.findings, at: new Date() });
    expect(again[0].state).toBe("suppressed");
    expect(again[0].suppressionReason).toMatch(/Rate limit/);
  });
});
