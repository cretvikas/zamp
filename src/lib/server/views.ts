import { ABANDON_MINUTES, COUNTRIES, STEPS } from "../engine/config";
import { hasBankChange } from "../engine/rules";
import { foldEvents, type RawEvent } from "../fold";
import { STAGES, type StageId } from "../stages";
import type { EvidenceCrop, Finding, FlagVerdict, Owner, SubmissionStatus } from "../types";
import { commsFor, retryStuck } from "./comms";
import { inBackground, sendDueReminders } from "./reminders";
import { all, one, run } from "./db";
import { eventsFor } from "./pipeline";
import { localBrief } from "./review";
import { attemptsByRef, documentsFor, findingsFor, getSubmission, latestByRef, riskFor, toSubmission, type Submission } from "./repo";
import { hasModel } from "./llm";
import { emailIsReal } from "./comms";
import { verifyStatusToken } from "./tokens";

export type DisplayStatus = "approved" | "pending_vendor" | "pending_internal" | "pending_both" | "rejected" | "abandoned" | "draft" | "processing";

export function displayStatus(
  s: { status: SubmissionStatus; owner: Owner; updatedAt: string; step: number; form: Submission["form"]; openedAt?: string | null },
  now = Date.now(),
): DisplayStatus {
  if (s.status === "pending") return s.owner === "vendor" ? "pending_vendor" : s.owner === "both" ? "pending_both" : "pending_internal";
  if (s.status === "draft") {
    if (now - new Date(s.updatedAt).getTime() <= ABANDON_MINUTES * 60_000) return "draft";
    return "abandoned";
  }
  return s.status;
}

export interface TableRow {
  id: string; ref: string; attempt: number; vendor: string; contact: string; email: string; country: string; countryLabel: string;
  status: DisplayStatus; step: number; stepLabel: string; score: number | null; flagged: boolean; verdict: FlagVerdict | null; highRisk: boolean;
  summary: string; updatedAt: string; createdAt: string;
}

export async function dashboard() {
  void retryStuck().catch(() => {});
  inBackground(() => sendDueReminders());
  const reminded = new Set(
    (await all<{ submission_id: string }>(`SELECT DISTINCT submission_id FROM communications WHERE type = 'reminder'`)).map((r) => r.submission_id),
  );
  const rows = await all<Record<string, unknown>>(
    `SELECT s.*, r.score, r.flag, r.verdict FROM submissions s
     LEFT JOIN risk_assessments r ON r.submission_id = s.id
     WHERE s.attempt = (SELECT MAX(attempt) FROM submissions x WHERE x.ref = s.ref)
     ORDER BY s.updated_at DESC`,
  );
  const now = Date.now();
  const table: TableRow[] = rows.map((r) => {
    const s = toSubmission(r);
    const status = displayStatus(s, now);
    const stepLabel = STEPS[Math.min(s.step, 5) - 1]?.long ?? "";
    const nudge = reminded.has(s.id) ? " · reminder sent" : "";
    return {
      id: s.id, ref: s.ref, attempt: s.attempt, vendor: s.form.legalName || s.email, contact: s.form.contactName || "", email: s.email,
      country: s.form.country ?? "IN", countryLabel: COUNTRIES[s.form.country ?? "IN"].label, status, step: s.step, stepLabel,
      score: r.score == null ? null : Number(r.score), flagged: !!Number(r.flag), verdict: (r.verdict as FlagVerdict) ?? null, highRisk: s.highRisk,
      summary: status === "abandoned" ? `Abandoned at step ${s.step} (${stepLabel.toLowerCase()})${nudge}`
        : status === "draft" ? `In progress, step ${s.step}` : s.decision?.summary ?? "",
      updatedAt: s.updatedAt, createdAt: s.createdAt,
    };
  });

  const count = (...st: DisplayStatus[]) => table.filter((t) => st.includes(t.status)).length;

  return {
    table,
    kpis: {
      total: table.filter((t) => !["draft", "abandoned"].includes(t.status)).length,
      approved: count("approved"),
      pendingVendor: count("pending_vendor", "pending_both"),
      pendingInternal: count("pending_internal", "pending_both"),
      rejected: count("rejected"),
      abandoned: count("abandoned"),
      openFlags: table.filter((t) => t.flagged && t.verdict === "open").length,
    },
    providers: { model: hasModel(), email: emailIsReal() },
  };
}

export async function runDetail(id: string) {
  const sub = await getSubmission(id);
  if (!sub) return null;
  const attempts = await attemptsByRef(sub.ref);
  const ids = attempts.map((a) => a.id);
  const [events, findings, risk, docs, comms, auditRows, previousFindings] = await Promise.all([
    eventsFor(id), findingsFor(id), riskFor(id), documentsFor(id), commsFor(ids),
    all<Record<string, unknown>>(`SELECT * FROM audit_log WHERE ref = ? ORDER BY id DESC`, [sub.ref]),
    sub.previousId ? findingsFor(sub.previousId) : Promise.resolve([] as Finding[]),
  ]);
  const fold = foldEvents(events);
  // Submissions decided before the briefing existed get one written from their own findings, once.
  if (sub.status === "pending" && sub.owner === "internal" && !sub.reviewBrief) {
    sub.reviewBrief = localBrief(findings, risk, sub.form);
    await run(`UPDATE submissions SET review_brief = ? WHERE id = ?`, [JSON.stringify(sub.reviewBrief), id]);
  }
  return {
    sub,
    status: displayStatus(sub),
    attempts: attempts.map((a) => ({ id: a.id, attempt: a.attempt, status: displayStatus(a), decidedAt: a.decidedAt, changed: a.changed })),
    ...fold,
    events,
    findings,
    previousFindings,
    risk,
    docs: docs.map((d) => ({ id: d.id, kind: d.kind, filename: d.filename, mime: d.mime, size: Number(d.size), carried: !!d.carried_from })),
    comms: comms as Record<string, unknown>[],
    audit: auditRows,
  };
}
export type RunDetail = NonNullable<Awaited<ReturnType<typeof runDetail>>>;

// Vendor projection. Everything a vendor can see goes through this function, and it is built from
// an allow-list: no rule IDs, no REVIEW findings, no risk data, no per-stage outcomes.
export interface VendorStatus {
  ref: string;
  attempt: number;
  legalName: string;
  state: "processing" | "approved" | "action" | "review" | "rejected";
  headline: string;
  detail: string;
  fixes: string[];
  canCorrect: boolean;
  stages: { id: StageId; title: string; state: "queued" | "running" | "done" }[];
  done: boolean;
  lastSeq: number;
  email: string;
  /** The message that actually went out, so the page can say what landed in their inbox. */
  notified: { subject: string; at: string; simulated: boolean } | null;
}

export function vendorStages(events: RawEvent[]) {
  const f = foldEvents(events);
  return {
    done: f.done,
    lastSeq: f.lastSeq,
    stages: STAGES.map((s, i) => {
      const st = f.stages[i].state;
      return { id: s.id, title: s.vendorTitle, state: st === "queued" ? ("queued" as const) : st === "running" ? ("running" as const) : ("done" as const) };
    }),
  };
}

export async function vendorStatus(ref: string, token: string): Promise<VendorStatus | null> {
  const sub = await latestByRef(ref);
  if (!sub || !verifyStatusToken(ref, sub.email, token)) return null;
  const { stages, done, lastSeq } = vendorStages(await eventsFor(sub.id));
  const findings = await findingsFor(sub.id);
  // Only a bank-change hold keeps fixes from the vendor. A rate-limited email must not.
  const bankChange = hasBankChange(findings);
  // Only a message that really went out. A suppressed one must never be announced as sent.
  const last = await one<{ subject: string; created_at: string; sent_at: string | null; simulated: number }>(
    `SELECT subject, created_at, sent_at, simulated FROM communications
     WHERE submission_id = ? AND type != 'admin_alert' AND send_state IN ('sent','delivered') AND subject IS NOT NULL
     ORDER BY created_at DESC LIMIT 1`,
    [sub.id],
  );
  const notified = last ? { subject: last.subject, at: last.sent_at ?? last.created_at, simulated: !!Number(last.simulated) } : null;
  const base = { ref, attempt: sub.attempt, legalName: sub.form.legalName ?? "", stages, done, lastSeq, email: sub.email, notified };

  if (!done || sub.status === "processing" || sub.status === "draft") {
    return { ...base, state: "processing", headline: "Checking your submission", detail: "This usually takes under a minute. You can leave this page open.", fixes: [], canCorrect: false };
  }
  if (sub.status === "approved") {
    return { ...base, state: "approved", headline: "You are approved", detail: `${sub.form.legalName} has been added to our vendor records. There is nothing more you need to do.`, fixes: [], canCorrect: false };
  }
  if (sub.status === "rejected") {
    const block = findings.find((f) => f.outcome === "block");
    return {
      ...base, state: "rejected", headline: "We cannot proceed with this submission",
      detail: block?.vendorMessage ?? "After review we are not able to proceed. This decision cannot be corrected by resubmitting.", fixes: [], canCorrect: false,
    };
  }
  const fixes = findings.filter((f) => f.outcome === "fix" && f.vendorMessage);
  if ((sub.owner === "vendor" || sub.owner === "both") && fixes.length && !bankChange) {
    return {
      ...base, state: "action", headline: fixes.length === 1 ? "We need one thing from you" : `We need ${fixes.length} things from you`,
      detail: "Everything else is saved. You only need to fix what is listed here.", fixes: fixes.map((f) => f.vendorMessage!), canCorrect: true,
    };
  }
  return { ...base, state: "review", headline: "Your submission is under review", detail: "You can expect to hear from us within 2 business days. There is nothing you need to do right now.", fixes: [], canCorrect: false };
}

export type { EvidenceCrop, Submission };
