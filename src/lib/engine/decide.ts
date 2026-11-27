import type { Decision, FlagVerdict, Finding, RiskAssessment } from "../types";
import { RISK_THRESHOLD } from "./config";
import { hasBankChange } from "./rules";

/** Turns the model's assessment into the only thing it may become: one REVIEW input. */
export function riskFinding(risk: RiskAssessment | null, verdict: FlagVerdict = "open"): Finding {
  const base = { ruleId: "C12" as const, title: "Risk read" };
  if (!risk) return { ...base, outcome: "na", internal: "Risk read did not run." };
  if (!risk.flag || risk.score < RISK_THRESHOLD) {
    return {
      ...base,
      outcome: "pass",
      internal: risk.note ? `Scored ${risk.score.toFixed(2)}. ${risk.note}` : `Risk score ${risk.score.toFixed(2)} is below the ${RISK_THRESHOLD.toFixed(2)} threshold.`,
      evidence: { score: risk.score },
    };
  }
  if (verdict === "dismissed") {
    return { ...base, outcome: "note", internal: `Flag at ${risk.score.toFixed(2)} dismissed by the admin.`, evidence: { score: risk.score } };
  }
  return {
    ...base,
    outcome: "review",
    risk: "high",
    internal: `Flagged at ${risk.score.toFixed(2)}: ${risk.reasons.map((r) => r.signal).join("; ")}`,
    evidence: { score: risk.score, categories: risk.categories },
  };
}

/**
 * The decision function. Four outcomes, in this order:
 *   1. any BLOCK   -> Rejected (fraud; the pipeline also blocklists the identity)
 *   2. any REVIEW  -> Pending with a human. Open fixes wait; the reviewer can send them on.
 *   3. any FIX     -> Pending with the vendor, who gets a scoped correction link
 *   4. otherwise   -> Approved
 * The risk read arrives only as the C12 finding built by riskFinding, so it can add a REVIEW
 * and cannot clear, lower or override anything.
 */
export function decide(findings: Finding[]): Decision {
  const by = (o: Finding["outcome"]) => findings.filter((f) => f.outcome === o);
  const blocks = by("block");
  const reviews = by("review").sort(rank);
  const fixes = by("fix");
  const notes = by("note");
  const highRisk = findings.some((f) => f.risk === "high" && (f.outcome === "review" || f.outcome === "fix" || f.outcome === "block"));

  if (blocks.length) {
    return { status: "rejected", owner: null, highRisk: true, blocks, reviews, fixes, notes, summary: blocks[0].internal };
  }
  if (reviews.length) {
    const lead = reviews.length > 1 ? `${reviews.length} findings need a human decision.` : reviews[0].ruleId === "C12" ? "Every check passed, but the risk read raised a flag." : reviews[0].internal;
    return {
      status: "pending", owner: "internal", highRisk, blocks, reviews, fixes, notes,
      summary: fixes.length ? `${lead} ${count(fixes.length, "fix")} also open.` : lead,
    };
  }
  if (fixes.length) {
    return {
      status: "pending", owner: "vendor", highRisk, blocks, reviews, fixes, notes,
      summary: `Waiting on the vendor for ${count(fixes.length, "correction")}.`,
    };
  }
  return {
    status: "approved", owner: null, highRisk: false, blocks, reviews, fixes, notes,
    summary: notes.length ? `All checks passed, with ${count(notes.length, "note")} on file.` : "All checks passed.",
  };
}

const RISK_ORDER = { high: 0, medium: 1, low: 2 };
function rank(a: Finding, b: Finding) {
  return RISK_ORDER[a.risk ?? "medium"] - RISK_ORDER[b.risk ?? "medium"];
}
function count(n: number, word: string) {
  const plural = word === "fix" ? "fixes" : `${word}s`;
  return `${n} ${n === 1 ? word : plural}`;
}

export interface CommPlanItem {
  type: "fix" | "holding" | "approval" | "rejection" | "admin_alert";
  action: "send" | "suppress";
  suppressionReason?: string;
}

/** What each outcome triggers. Pure, so E3's deliberate silence is unit-tested. */
export function planComms(decision: Decision, findings: Finding[]): CommPlanItem[] {
  const alert: CommPlanItem = { type: "admin_alert", action: "send" };
  if (hasBankChange(findings)) {
    return [
      {
        type: decision.fixes.length ? "fix" : "holding",
        action: "suppress",
        suppressionReason:
          "Bank change on an existing vendor. Nothing goes to the address on this submission, because an attacker who controls it must not learn the change landed. Verify by calling the contact on file.",
      },
      alert,
    ];
  }
  if (decision.status === "approved") return [{ type: "approval", action: "send" }];
  if (decision.status === "rejected") return [{ type: "rejection", action: "send" }];
  if (decision.owner === "vendor") return [{ type: "fix", action: "send" }];
  return [{ type: "holding", action: "send" }, alert];
}
