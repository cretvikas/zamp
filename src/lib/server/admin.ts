import { decide, riskFinding } from "../engine/decide";
import { hasBankChange } from "../engine/rules";
import { addToBlocklist } from "./blocklist";
import type { Finding } from "../types";
import { approvalEmail, baseUrl, flush, holdingEmail, recordComm, rejectionEmail, scopeFrom, fixEmail, statusUrl } from "./comms";
import { j, nowIso, run } from "./db";
import { audit, findingsFor, getSubmission, latestByRef, riskFor, saveFindings, upsertMaster, type Submission } from "./repo";
import { emit } from "./pipeline";
import { checkCorrectionToken, issueCorrectionToken } from "./tokens";


async function applyStatus(sub: Submission, status: "approved" | "rejected" | "pending", owner: Submission["owner"], summary: string, highRisk: boolean, at: string) {
  await run(`UPDATE submissions SET status = ?, owner = ?, high_risk = ?, decision = ?, decided_at = ?, updated_at = ? WHERE id = ?`,
    [status, owner, highRisk ? 1 : 0, JSON.stringify({ summary }), at, at, sub.id]);
  await emit(sub.id, "decision", status === "approved" ? "passed" : status === "rejected" ? "failed" : "warning",
    { summary, status, owner, highRisk, rerun: true }, undefined, at);
}

async function sendVendor(sub: Submission, type: "approval" | "rejection" | "holding", m: Parameters<typeof recordComm>[0]["m"]) {
  const id = await recordComm({ submissionId: sub.id, type, recipient: sub.email, m, state: "queued", automated: false });
  await flush(id);
}

async function notifyOutcome(sub: Submission, status: string, reason: string, bankChange: boolean) {
  const url = statusUrl(sub.ref, sub.email);
  if (bankChange) {
    await recordComm({
      submissionId: sub.id, type: status === "approved" ? "approval" : "rejection", recipient: sub.email, state: "suppressed", automated: false,
      suppression: "Bank change on an existing vendor. Confirmed by phone with the contact on file, so no message goes to the address on the submission.",
    });
    return;
  }
  if (status === "approved") await sendVendor(sub, "approval", approvalEmail(sub.ref, sub.form, url));
  if (status === "rejected") await sendVendor(sub, "rejection", rejectionEmail(sub.ref, sub.form, reason, url));
}

/** Confirm keeps the hold. Dismiss re-runs the decision without the flag; the flag cannot do anything else. */
export async function setFlagVerdict(id: string, verdict: "confirmed" | "dismissed", reason: string) {
  const sub = await getSubmission(id);
  const risk = await riskFor(id);
  if (!sub || !risk || !risk.flag) throw new Error("No open flag on this submission");
  if (risk.verdict !== "open") throw new Error("This flag has already been decided");
  if (verdict === "dismissed" && !reason.trim()) throw new Error("A dismissal needs a reason");
  const at = nowIso();
  await run(`UPDATE risk_assessments SET verdict = ?, dismissal_reason = ?, decided_at = ? WHERE submission_id = ?`, [verdict, reason || null, at, id]);
  await audit({ submissionId: id, ref: sub.ref, actor: "admin", action: verdict === "confirmed" ? "Flag confirmed" : "Flag dismissed", detail: reason || undefined, at });
  if (verdict === "confirmed") return { status: sub.status, owner: sub.owner };

  const finding = riskFinding(risk, "dismissed");
  await saveFindings(id, [finding], at);
  const findings = await findingsFor(id);
  const d = decide(findings);
  await applyStatus(sub, d.status, d.owner, d.summary, d.highRisk, at);
  await audit({ submissionId: id, ref: sub.ref, actor: "rule engine", action: "Decision re-run", detail: d.summary, from: sub.owner ? `pending (${sub.owner})` : sub.status, to: d.owner ? `${d.status} (${d.owner})` : d.status, at });
  if (d.status === "approved") {
    await upsertMaster(sub, at);
    await notifyOutcome(sub, "approved", "", hasBankChange(findings));
  }
  return { status: d.status, owner: d.owner };
}

/** P2: a written reason is mandatory, and the override is logged as a human act, not a rule result. */
export async function override(id: string, action: "approve" | "reject", reason: string) {
  const sub = await getSubmission(id);
  if (!sub) throw new Error("Submission not found");
  if (!reason.trim()) throw new Error("An override needs a written reason");
  if (sub.status !== "pending") throw new Error("Only a pending submission can be overridden");
  const at = nowIso();
  const findings = await findingsFor(id);
  const status = action === "approve" ? "approved" : "rejected";
  await applyStatus(sub, status, null, `Admin override: ${reason}`, sub.highRisk, at);
  await audit({ submissionId: id, ref: sub.ref, actor: "admin", action: action === "approve" ? "Override: approved" : "Override: rejected", detail: reason, from: `pending (${sub.owner})`, to: status, at });
  await run(`UPDATE risk_assessments SET verdict = CASE WHEN verdict = 'open' THEN ? ELSE verdict END, decided_at = COALESCE(decided_at, ?) WHERE submission_id = ? AND flag = 1`,
    [action === "approve" ? "dismissed" : "confirmed", at, id]);
  if (action === "approve") await upsertMaster(sub, at);
  else {
    await addToBlocklist(sub, `Rejected by an admin: ${reason}`, at);
    await audit({ submissionId: id, ref: sub.ref, actor: "admin", action: "Blocklisted", detail: "Email, tax ID and bank account can no longer register.", at });
  }
  await notifyOutcome(sub, status, "After review we are not able to proceed. This decision cannot be corrected by resubmitting.", hasBankChange(findings));
  return { status, owner: null };
}

/** Turns a REVIEW with a recommended action, like E1b's bank letter, into a scoped correction request. */
export async function requestCorrection(id: string, ruleId: string) {
  const sub = await getSubmission(id);
  if (!sub) throw new Error("Submission not found");
  const findings = await findingsFor(id);
  if (hasBankChange(findings)) throw new Error("Bank-change cases are verified by phone, never by emailing the submission address");
  const f = findings.find((x) => x.ruleId === ruleId);
  if (!f?.reopenDocs?.length) throw new Error("This finding has nothing the vendor can correct");
  const legal = sub.form.legalName;
  const msg = f.reopenDocs.includes("bank_proof")
    ? `Please upload a bank letter or cheque showing the account in your registered business name ("${legal}").`
    : `Please upload a copy of this document in your registered business name ("${legal}").`;
  const scope = scopeFrom([{ ...f, outcome: "fix", vendorMessage: msg }]);
  const token = await issueCorrectionToken(sub.id, sub.email, scope);
  const m = fixEmail(sub.ref, sub.form, [msg], `${baseUrl()}/correct/${token}`);
  const cid = await recordComm({ submissionId: sub.id, type: "fix", recipient: sub.email, m, state: "queued", scope, automated: false });
  await flush(cid);
  await run(`UPDATE rule_results SET vendor_message = ? WHERE submission_id = ? AND rule_id = ?`, [msg, sub.id, ruleId]);
  await audit({ submissionId: id, ref: sub.ref, actor: "admin", action: "Correction requested", detail: msg });
}

/** Vendor asks for a fresh link from the expired page. Only ever goes to the bound email. */
export async function resendLink(rawToken: string) {
  const check = await checkCorrectionToken(rawToken);
  if (check.state === "invalid") return { ok: false as const, message: "This link is not valid." };
  const first = await getSubmission(check.submissionId);
  if (!first) return { ok: false as const, message: "This link is not valid." };
  const latest = (await latestByRef(first.ref))!;
  const url = statusUrl(latest.ref, latest.email);
  if (latest.status !== "pending" || latest.owner === "internal") {
    const m = holdingEmail(latest.ref, latest.form, url);
    m.subject = `Your onboarding status (Ref ${latest.ref})`;
    m.body = `Hi ${(latest.form.contactName ?? "there").split(" ")[0]}, there is nothing left for you to correct on ${latest.ref}. The link below shows where things stand.`;
    const id = await recordComm({ submissionId: latest.id, type: "status_link", recipient: latest.email, m, state: "queued", automated: false });
    await flush(id);
    return { ok: true as const, email: latest.email, nothingToFix: true };
  }
  const findings = await findingsFor(latest.id);
  const fixes = findings.filter((f) => f.outcome === "fix");
  const scope = scopeFrom(fixes);
  const token = await issueCorrectionToken(latest.id, latest.email, scope);
  const m = fixEmail(latest.ref, latest.form, fixes.map((f) => f.vendorMessage!), `${baseUrl()}/correct/${token}`);
  const id = await recordComm({ submissionId: latest.id, type: "fix", recipient: latest.email, m, state: "queued", scope, automated: false });
  await flush(id);
  await audit({ submissionId: latest.id, ref: latest.ref, actor: "vendor", action: "Fresh correction link requested" });
  return { ok: true as const, email: latest.email, nothingToFix: false };
}

export async function sendReminder(id: string) {
  const sub = await getSubmission(id);
  if (!sub || sub.status !== "draft") throw new Error("Only an unfinished draft can be reminded");
  const { sendReminderFor } = await import("./reminders");
  await sendReminderFor(sub, { automated: false });
}

export { j };
