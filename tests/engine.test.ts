import { describe, expect, it } from "vitest";
import { decide, planComms, riskFinding } from "@/lib/engine/decide";
import { nameBand, nameSimilarity } from "@/lib/engine/names";
import { affectedRules, correctionRounds, fixInvariantViolation, masterSignals, RULES, runRule, type RuleInput } from "@/lib/engine/rules";
import { einIssue, gstinCheckChar, gstinIssue, ifscIssue, panIssue, routingIssue, ukVatIssue } from "@/lib/engine/validators";
import { gstin, MASTER, SCENARIOS } from "@/lib/packs/scenarios";
import type { Finding, MasterVendor, RiskAssessment, VendorForm } from "@/lib/types";

const risk = (score: number): RiskAssessment => ({ flag: score >= 0.6, score, categories: [], reasons: [{ signal: "x", evidence_ref: "form", confidence: 0.5 }], model: "m", promptVersion: "v", simulated: true });
const f = (outcome: Finding["outcome"], extra: Partial<Finding> = {}): Finding => ({ ruleId: "C01", title: "t", outcome, internal: "i", ...extra });

describe("validators", () => {
  it("PAN", () => {
    expect(panIssue("ABCPE1234F")).toBeNull();
    expect(panIssue("ABC1234F")).not.toBeNull();
  });
  it("GSTIN check character", () => {
    const g = gstin("27", "AABCS1429K");
    expect(gstinIssue(g)).toBeNull();
    expect(g[14]).toBe(gstinCheckChar(g.slice(0, 14)));
    const wrong = g.slice(0, 14) + (g[14] === "0" ? "1" : "0");
    expect(gstinIssue(wrong)).toMatch(/does not check out/);
  });
  it("IFSC", () => {
    expect(ifscIssue("HDFC0001234")).toBeNull();
    expect(ifscIssue("HDFC1001234")).not.toBeNull();
  });
  it("EIN and ABA", () => {
    expect(einIssue("12-3456789")).toBeNull();
    expect(einIssue("123456789")).not.toBeNull();
    expect(routingIssue("125000024")).toBeNull();
    expect(routingIssue("125000025")).toMatch(/does not check out/);
  });
  it("UK VAT", () => {
    expect(ukVatIssue("GB123456782")).toBeNull();
    expect(ukVatIssue("GB123456789")).not.toBeNull();
  });
});

describe("name matching, PRD section 10 worked examples", () => {
  it("suffix variants are identical after normalising", () => {
    expect(nameSimilarity("Sri Lakshmi Traders Pvt Ltd", "SRI LAKSHMI TRADERS PRIVATE LIMITED")).toBe(1);
    expect(nameSimilarity("Sri Lakshmi Traders Pvt. Ltd.", "Sri Lakshmi Traders Private Limited")).toBe(1);
  });
  it("a close but different entity lands in the grey zone", () => {
    expect(nameBand(nameSimilarity("Sri Lakshmi Traders Pvt Ltd", "Sri Lakshmi Trading Co"))).toBe("grey");
  });
  it("a personal account is a mismatch", () => {
    expect(nameBand(nameSimilarity("Sri Lakshmi Traders Pvt Ltd", "R. Sharma"))).toBe("mismatch");
  });
});

describe("decision precedence", () => {
  it("BLOCK beats everything", () => expect(decide([f("block"), f("review"), f("fix")]).status).toBe("rejected"));
  it("REVIEW beats FIX: a human decides, the fixes stay on file", () => {
    const d = decide([f("review"), f("fix", { ruleId: "C03" })]);
    expect([d.status, d.owner]).toEqual(["pending", "internal"]);
    expect(d.fixes).toHaveLength(1);
  });
  it("REVIEW only", () => expect(decide([f("review")]).owner).toBe("internal"));
  it("FIX only", () => expect(decide([f("fix")]).owner).toBe("vendor"));
  it("notes approve", () => expect(decide([f("note"), f("pass")]).status).toBe("approved"));
  it("sorts reviews by severity", () => {
    const d = decide([f("review", { risk: "low", ruleId: "C05" }), f("review", { risk: "high", ruleId: "C09" })]);
    expect(d.reviews[0].ruleId).toBe("C09");
  });
});

describe("the risk read can only escalate", () => {
  it("a flag turns Approved into Pending (internal)", () => {
    const d = decide([f("pass"), riskFinding(risk(0.78))]);
    expect([d.status, d.owner]).toEqual(["pending", "internal"]);
  });
  it("a flag cannot rescue a Rejected", () => expect(decide([f("block"), riskFinding(risk(0.9))]).status).toBe("rejected"));
  it("a clean read cannot clear a FIX", () => expect(decide([f("fix"), riskFinding(risk(0.01))]).owner).toBe("vendor"));
  it("a clean read cannot clear a REVIEW", () => expect(decide([f("review"), riskFinding(risk(0.01))]).status).toBe("pending"));
  it("a score under 0.60 is stored but does not hold", () => expect(riskFinding(risk(0.59)).outcome).toBe("pass"));
  it("never yields a block", () => {
    for (const s of [0, 0.3, 0.6, 0.99]) expect(riskFinding(risk(s)).outcome).not.toBe("block");
  });
  it("a dismissed flag re-decides to Approved", () => expect(decide([riskFinding(risk(0.78), "dismissed")]).status).toBe("approved"));
  it("a flag is never a reason to email", () => {
    const fs = [riskFinding(risk(0.78))];
    const plan = planComms(decide(fs), fs);
    expect(plan.map((p) => p.type)).toEqual(["holding", "admin_alert"]);
  });
});

describe("who hears what", () => {
  const bankChange = f("review", { ruleId: "C09", risk: "high" });
  it("E3 suppresses every vendor message and records it", () => {
    const plan = planComms(decide([bankChange]), [bankChange]);
    expect(plan[0]).toMatchObject({ type: "holding", action: "suppress" });
    expect(plan[0].suppressionReason).toMatch(/attacker/);
    expect(plan.filter((p) => p.action === "send").map((p) => p.type)).toEqual(["admin_alert"]);
  });
  it("E3 stays silent even with a fix on the same submission", () => {
    const fs = [bankChange, f("fix", { ruleId: "C03" })];
    const plan = planComms(decide(fs), fs);
    expect(plan.some((p) => p.action === "send" && p.type === "fix")).toBe(false);
  });
  it("a REVIEW with open fixes sends a holding message and the alert, not the fixes", () => {
    const fs = [f("review"), f("fix", { ruleId: "C03" })];
    expect(planComms(decide(fs), fs).map((p) => p.type)).toEqual(["holding", "admin_alert"]);
  });
  it("a rejection sends the rejection notice", () => {
    const fs = [f("block", { ruleId: "C07" })];
    expect(planComms(decide(fs), fs).map((p) => p.type)).toEqual(["rejection"]);
  });
});

describe("C11: no vendor is ever emailed 'something is wrong'", () => {
  const blank: VendorForm = { country: "IN" };
  const messy: Partial<RuleInput>[] = [
    { form: blank },
    { form: { country: "IN", legalName: "Sri Lakshmi Traders Pvt Ltd", pan: "BAD", gstin: "BAD", ifsc: "BAD", accountHolder: "R. Sharma", entityType: "Pvt Ltd" } },
    { form: { country: "US", legalName: "A Inc", ein: "1", routing: "1", accountHolder: "Z" } },
    { form: { country: "UK", legalName: "B Ltd", crn: "1", vat: "1", sortCode: "1", accountHolder: "Q" } },
  ];
  it("every FIX carries a message and names what to reopen", () => {
    let fixes = 0;
    for (const m of messy) {
      const input: RuleInput = { form: {}, docs: {}, uploaded: [], master: { duplicates: [], bankChange: null }, sanctions: null, blocked: null, ...m };
      for (const r of RULES) {
        const out = runRule(r, input);
        if (out.outcome === "fix") fixes++;
        expect(fixInvariantViolation(out)).toBeNull();
      }
    }
    expect(fixes).toBeGreaterThanOrEqual(5);
  });
  it("catches a bare FIX", () => expect(fixInvariantViolation(f("fix"))).toMatch(/no vendor message/));
  it("catches a leaked rule ID", () => expect(fixInvariantViolation(f("fix", { vendorMessage: "C04 failed", reopenDocs: ["tax_doc"] }))).toMatch(/leaks/));
});

describe("partial re-run", () => {
  it("a bank proof upload touches only the checks that read it, plus the fraud screens", () => {
    const ids = affectedRules([], ["bank_proof"]);
    expect([...ids].sort()).toEqual(["C01", "C02", "C04", "C06", "C07", "C08", "C09"]);
  });
  it("a PAN edit does not re-run the account holder check", () => {
    const ids = affectedRules(["pan"], []);
    expect(ids.has("C03")).toBe(true);
    expect(ids.has("C06")).toBe(false);
  });
});

describe("test pack", () => {
  it("every CIN agrees with its certificate's incorporation year", () => {
    const now = new Date("2026-11-06T00:00:00Z");
    for (const s of SCENARIOS.filter((x) => x.form.country === "IN")) {
      const coi = s.docs(now).incorporation as { cin: string; date: string };
      expect(coi.cin.slice(8, 12), s.id).toBe(coi.date.slice(0, 4));
    }
  });
});

describe("correction rounds", () => {
  it("two rounds of fixes are fine, a third goes to a human", () => {
    expect(correctionRounds(2, [f("fix")]).outcome).toBe("pass");
    expect(correctionRounds(3, [f("fix")]).outcome).toBe("review");
    expect(correctionRounds(9, [f("pass")]).outcome).toBe("pass");
  });
});

describe("fraud checks", () => {
  const C07 = RULES.find((r) => r.id === "C07")!;
  const base: RuleInput = { form: {}, docs: {}, uploaded: [], master: { duplicates: [], bankChange: null }, sanctions: null, blocked: null };
  it("a blocklisted identity is a BLOCK", () => {
    expect(runRule(C07, { ...base, blocked: { on: "tax_id", ref: "VG-0001", reason: "x" } }).outcome).toBe("block");
    expect(runRule(C07, base).outcome).toBe("pass");
  });
  it("an account already on another vendor is a BLOCK", () => {
    const C09 = RULES.find((r) => r.id === "C09")!;
    expect(runRule(C09, { ...base, master: { duplicates: [{ vendorName: "X", on: "bank_account" }], bankChange: null } }).outcome).toBe("block");
  });
});

describe("vendor master signals", () => {
  const master = MASTER.map((m, i) => ({ ...m, id: `v${i}` })) as MasterVendor[];
  it("same PAN, different account is a bank change", () => {
    const form = SCENARIOS.find((s) => s.id === "e3")!.form;
    expect(masterSignals(form, master).bankChange?.vendor.legalName).toBe("Balaji Cold Storage Pvt Ltd");
  });
  it("same account, different PAN is a duplicate", () => {
    const form = SCENARIOS.find((s) => s.id === "dupe")!.form;
    expect(masterSignals(form, master).duplicates[0]).toMatchObject({ on: "bank_account" });
  });
});

describe("open admin demo switch", () => {
  it("is off unless ADMIN_OPEN is exactly true", async () => {
    const { adminOpen } = await import("../src/lib/server/auth");
    const prev = process.env.ADMIN_OPEN;
    try {
      delete process.env.ADMIN_OPEN; expect(adminOpen()).toBe(false);
      process.env.ADMIN_OPEN = "yes"; expect(adminOpen()).toBe(false);
      process.env.ADMIN_OPEN = "true"; expect(adminOpen()).toBe(true);
    } finally { if (prev === undefined) delete process.env.ADMIN_OPEN; else process.env.ADMIN_OPEN = prev; }
  });
});
