import { ABANDON_MINUTES, COUNTRIES, STEPS } from "../engine/config";
import { linkOpened } from "../drafts";
import { foldEvents, type RawEvent } from "../fold";
import { STAGES, type StageId } from "../stages";
import type { DocKind, EvidenceCrop, Finding, FlagVerdict, Owner, SubmissionStatus } from "../types";
import { commsFor, retryStuck } from "./comms";
import { inBackground, sendDueReminders } from "./reminders";
import { all } from "./db";
import { eventsFor } from "./pipeline";
import { attemptsByRef, documentsFor, findingsFor, getSubmission, latestByRef, riskFor, toSubmission, type RiskRow, type Submission } from "./repo";
import { hasModel } from "./llm";
import { emailIsReal } from "./comms";
import { verifyStatusToken } from "./tokens";

export type DisplayStatus = "approved" | "pending_vendor" | "pending_internal" | "pending_both" | "rejected" | "abandoned" | "unopened" | "draft" | "processing";

export function displayStatus(
  s: { status: SubmissionStatus; owner: Owner; updatedAt: string; step: number; form: Submission["form"]; openedAt?: string | null },
  now = Date.now(),
): DisplayStatus {
  if (s.status === "pending") return s.owner === "vendor" ? "pending_vendor" : s.owner === "both" ? "pending_both" : "pending_internal";
  if (s.status === "draft") {
    if (now - new Date(s.updatedAt).getTime() <= ABANDON_MINUTES * 60_000) return "draft";
    // Abandoned means they opened the form and stopped. Never opening the link is its own group.
    return linkOpened(s) ? "abandoned" : "unopened";
  }
  return s.status;
}

export interface TableRow {
  id: string; ref: string; attempt: number; vendor: string; contact: string; email: string; country: string; countryLabel: string;
  status: DisplayStatus; step: number; stepLabel: string; neverOpened: boolean; score: number | null; flagged: boolean; verdict: FlagVerdict | null; highRisk: boolean;
  summary: string; updatedAt: string; createdAt: string;
}

export interface AlertCard {
  id: string; ref: string; vendor: string; country: string; at: string; owner: Owner; highRisk: boolean; fixSent: boolean;
  flag: { score: number; reasons: RiskRow["reasons"]; categories: string[]; simulated: boolean; model: string } | null;
  reviews: Finding[];
  docs: { id: string; kind: DocKind; mime: string; filename: string }[];
}

export async function dashboard() {
  void retryStuck().catch(() => {});
  inBackground(() => sendDueReminders());
  const reminded = new Set(
    (await all<{ submission_id: string }>(`SELECT DISTINCT submission_id FROM communications WHERE type IN ('reminder','link_reminder')`)).map((r) => r.submission_id),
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
    const neverOpened = (status === "draft" || status === "unopened") && !linkOpened(s);
    const nudge = reminded.has(s.id) ? " · reminder sent" : "";
    return {
      id: s.id, ref: s.ref, attempt: s.attempt, vendor: s.form.legalName || s.email, contact: s.form.contactName || "", email: s.email,
      country: s.form.country ?? "IN", countryLabel: COUNTRIES[s.form.country ?? "IN"].label, status, step: s.step, stepLabel,
      score: r.score == null ? null : Number(r.score), flagged: !!Number(r.flag), verdict: (r.verdict as FlagVerdict) ?? null, highRisk: s.highRisk,
      neverOpened,
      summary: status === "unopened" ? `Link sent, never opened${nudge}`
        : status === "abandoned" ? `Abandoned at step ${s.step} (${stepLabel.toLowerCase()})${nudge}`
        : status === "draft" ? neverOpened ? "Link sent, not opened yet" : `In progress, step ${s.step}` : s.decision?.summary ?? "",
      updatedAt: s.updatedAt, createdAt: s.createdAt,
    };
  });

  const count = (...st: DisplayStatus[]) => table.filter((t) => st.includes(t.status)).length;
  const alertRows = table.filter((t) => t.status === "pending_internal" || t.status === "pending_both");
  const alerts: AlertCard[] = [];
  for (const t of alertRows) {
    const [findings, risk, docs, comms] = await Promise.all([findingsFor(t.id), riskFor(t.id), documentsFor(t.id), commsFor([t.id])]);
    const openFlag = risk?.flag && risk.verdict === "open";
    const reviews = findings.filter((f) => f.outcome === "review" && f.ruleId !== "R20");
    if (!openFlag && !reviews.length) continue;
    alerts.push({
      id: t.id, ref: t.ref, vendor: t.vendor, country: t.countryLabel, at: t.updatedAt, owner: t.status === "pending_both" ? "both" : "internal",
      highRisk: t.highRisk, fixSent: (comms as Record<string, unknown>[]).some((c) => c.type === "fix" && c.send_state !== "suppressed"),
      flag: openFlag ? { score: risk!.score, reasons: risk!.reasons, categories: risk!.categories, simulated: risk!.simulated, model: risk!.model } : null,
      reviews, docs: docs.map((d) => ({ id: d.id, kind: d.kind, mime: d.mime, filename: d.filename })),
    });
  }
  alerts.sort((a, b) => b.at.localeCompare(a.at));

  return {
    table,
    alerts,
    kpis: {
      total: table.filter((t) => !["draft", "abandoned", "unopened"].includes(t.status)).length,
      approved: count("approved"),
      pendingVendor: count("pending_vendor", "pending_both"),
      pendingInternal: count("pending_internal", "pending_both"),
      rejected: count("rejected"),
      abandoned: count("abandoned"),
      neverOpened: count("unopened"),
      openFlags: alerts.length,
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
  const bankChange = findings.some((f) => f.ruleId === "R14" && f.outcome === "review");
  const base = { ref, attempt: sub.attempt, legalName: sub.form.legalName ?? "", stages, done, lastSeq, email: sub.email };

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
