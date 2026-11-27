import type { Country, DocKind, Extraction, FieldKey, Finding, FlagVerdict, MasterVendor, Owner, RiskAssessment, RuleId, SubmissionStatus, VendorForm } from "../types";
import type { ReviewBrief } from "./review";
import { all, j, newId, nowIso, one, pj, run } from "./db";

export interface Submission {
  id: string; ref: string; attempt: number; previousId: string | null; email: string; form: VendorForm; step: number;
  status: SubmissionStatus; owner: Owner; highRisk: boolean; riskFlag: boolean;
  decision: { summary: string } | null; changed: { fields: FieldKey[]; docs: DocKind[] } | null;
  /** Why a person has to decide, written at decision time. Null unless the submission was held. */
  reviewBrief: ReviewBrief | null;
  createdAt: string; updatedAt: string; submittedAt: string | null; decidedAt: string | null; openedAt: string | null;
}

type SubRow = Record<string, unknown>;
export function toSubmission(r: SubRow): Submission {
  return {
    id: r.id as string, ref: r.ref as string, attempt: Number(r.attempt), previousId: (r.previous_id as string) ?? null,
    email: r.email as string, form: pj(r.form, {}), step: Number(r.step), status: r.status as SubmissionStatus,
    owner: (r.owner as Owner) ?? null, highRisk: !!Number(r.high_risk), riskFlag: !!Number(r.risk_flag),
    decision: pj(r.decision, null), changed: pj(r.changed, null), reviewBrief: pj(r.review_brief, null),
    createdAt: r.created_at as string, updatedAt: r.updated_at as string,
    submittedAt: (r.submitted_at as string) ?? null, decidedAt: (r.decided_at as string) ?? null, openedAt: (r.opened_at as string) ?? null,
  };
}

export async function getSubmission(id: string) {
  const r = await one<SubRow>(`SELECT * FROM submissions WHERE id = ?`, [id]);
  return r ? toSubmission(r) : null;
}
export async function latestByRef(ref: string) {
  const r = await one<SubRow>(`SELECT * FROM submissions WHERE ref = ? ORDER BY attempt DESC LIMIT 1`, [ref]);
  return r ? toSubmission(r) : null;
}
export async function attemptsByRef(ref: string) {
  return (await all<SubRow>(`SELECT * FROM submissions WHERE ref = ? ORDER BY attempt`, [ref])).map(toSubmission);
}

export async function createDraft(email = "", at = nowIso()) {
  const id = newId("sub");
  const form: VendorForm = email ? { contactEmail: email } : {};
  // The reference is computed inside the INSERT, so concurrent drafts cannot share one.
  const row = await one<{ ref: string }>(
    `INSERT INTO submissions (id, ref, email, form, step, status, created_at, updated_at)
     SELECT ?, 'VG-' || printf('%04d', COALESCE(MAX(CAST(SUBSTR(ref, 4) AS INTEGER)), 0) + 1), ?, ?, 1, 'draft', ?, ? FROM submissions
     RETURNING ref`,
    [id, email, JSON.stringify(form), at, at],
  );
  const ref = row!.ref;
  await audit({ submissionId: id, ref, actor: "vendor", action: "Draft started", at });
  return (await getSubmission(id))!;
}

export async function findDraft(email: string) {
  const r = await one<SubRow>(`SELECT * FROM submissions WHERE email = ? AND status = 'draft' ORDER BY updated_at DESC LIMIT 1`, [email]);
  return r ? toSubmission(r) : null;
}

/** First open of the onboarding link. Also restarts the abandonment clock. */
export async function markOpened(id: string, ref: string, at = nowIso()) {
  const r = await run(`UPDATE submissions SET opened_at = ?, updated_at = ? WHERE id = ? AND opened_at IS NULL`, [at, at, id]);
  if (r.rowsAffected) await audit({ submissionId: id, ref, actor: "vendor", action: "Opened the onboarding link", at });
}

/** Saves the draft. The contact email on the form becomes the address every later email goes to. */
export async function saveDraft(id: string, form: VendorForm, step: number) {
  const email = (form.contactEmail ?? "").trim().toLowerCase();
  await run(
    `UPDATE submissions SET form = ?, step = MAX(step, ?), email = CASE WHEN ? <> '' THEN ? ELSE email END, updated_at = ? WHERE id = ? AND status = 'draft'`,
    [JSON.stringify(form), step, email, email, nowIso(), id],
  );
}

export interface DocRow {
  id: string; submission_id: string; kind: DocKind; filename: string; mime: string; size: number; data: ArrayBuffer | Uint8Array; carried_from: string | null;
}
export const docBytes = (d: DocRow) => (d.data instanceof Uint8Array ? d.data : new Uint8Array(d.data));

export async function documentsFor(submissionId: string, withData = false) {
  const cols = withData ? "*" : "id, submission_id, kind, filename, mime, size, carried_from, created_at";
  return all<DocRow>(`SELECT ${cols} FROM documents WHERE submission_id = ? ORDER BY created_at`, [submissionId]);
}

export async function putDocument(submissionId: string, kind: DocKind, filename: string, mime: string, data: Uint8Array, at = nowIso(), carriedFrom: string | null = null) {
  await run(`DELETE FROM documents WHERE submission_id = ? AND kind = ?`, [submissionId, kind]);
  const id = newId("doc");
  await run(
    `INSERT INTO documents (id, submission_id, kind, filename, mime, size, data, carried_from, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
    [id, submissionId, kind, filename, mime, data.byteLength, data, carriedFrom, at],
  );
  return id;
}

export async function audit(a: { submissionId?: string; ref?: string; actor: string; action: string; detail?: string; from?: string | null; to?: string | null; at?: string }) {
  await run(
    `INSERT INTO audit_log (submission_id, ref, actor, action, detail, from_status, to_status, at) VALUES (?,?,?,?,?,?,?,?)`,
    [a.submissionId ?? null, a.ref ?? null, a.actor, a.action, a.detail ?? null, a.from ?? null, a.to ?? null, a.at ?? nowIso()],
  );
}

export async function saveFindings(submissionId: string, findings: Finding[], at = nowIso()) {
  for (const f of findings) {
    await run(
      `INSERT INTO rule_results (id, submission_id, rule_id, title, outcome, risk, evidence, vendor_message, internal_message, reopen_fields, reopen_docs, recommended_action, carried, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(submission_id, rule_id) DO UPDATE SET outcome=excluded.outcome, risk=excluded.risk, evidence=excluded.evidence,
       vendor_message=excluded.vendor_message, internal_message=excluded.internal_message, reopen_fields=excluded.reopen_fields,
       reopen_docs=excluded.reopen_docs, recommended_action=excluded.recommended_action, carried=excluded.carried`,
      [newId("res"), submissionId, f.ruleId, f.title, f.outcome, f.risk ?? null, j(f.evidence), f.vendorMessage ?? null, f.internal,
        j(f.reopenFields), j(f.reopenDocs), f.recommendedAction ?? null, f.carried ? 1 : 0, at],
    );
  }
}

export async function findingsFor(submissionId: string): Promise<Finding[]> {
  const rows = await all<Record<string, unknown>>(`SELECT * FROM rule_results WHERE submission_id = ? ORDER BY rule_id`, [submissionId]);
  return rows.map((r) => ({
    ruleId: r.rule_id as RuleId, title: r.title as string, outcome: r.outcome as Finding["outcome"],
    risk: (r.risk as Finding["risk"]) ?? undefined, internal: r.internal_message as string,
    vendorMessage: (r.vendor_message as string) ?? undefined, reopenFields: pj(r.reopen_fields, undefined),
    reopenDocs: pj(r.reopen_docs, undefined), evidence: pj(r.evidence, undefined),
    recommendedAction: (r.recommended_action as string) ?? undefined, carried: !!Number(r.carried),
  }));
}

export async function extractionsFor(submissionId: string) {
  const rows = await all<{ kind: DocKind; data: string; document_id: string; carried: number }>(`SELECT kind, data, document_id, carried FROM extractions WHERE submission_id = ?`, [submissionId]);
  return rows.map((r) => ({ kind: r.kind, documentId: r.document_id, carried: !!Number(r.carried), extraction: pj<Extraction | null>(r.data, null)! }));
}

export interface RiskRow extends RiskAssessment { verdict: FlagVerdict; dismissalReason: string | null; decidedAt: string | null; createdAt: string }
export async function riskFor(submissionId: string): Promise<RiskRow | null> {
  const r = await one<Record<string, unknown>>(`SELECT * FROM risk_assessments WHERE submission_id = ?`, [submissionId]);
  if (!r) return null;
  return {
    flag: !!Number(r.flag), score: Number(r.score), categories: pj(r.categories, []), reasons: pj(r.reasons, []), model: r.model as string,
    promptVersion: r.prompt_version as string, simulated: !!Number(r.simulated), error: (r.error as string) ?? undefined,
    verdict: r.verdict as FlagVerdict, dismissalReason: (r.dismissal_reason as string) ?? null, decidedAt: (r.decided_at as string) ?? null, createdAt: r.created_at as string,
  };
}

export const toMaster = (r: Record<string, unknown>): MasterVendor => ({
  id: r.id as string, legalName: r.legal_name as string, country: r.country as Country, taxId: r.tax_id as string,
  accountNumber: r.account_number as string, bankCode: r.bank_code as string, bankName: r.bank_name as string,
  contactName: r.contact_name as string, contactEmail: r.contact_email as string, contactPhone: r.contact_phone as string,
});
export const listMaster = async () => (await all<Record<string, unknown>>(`SELECT * FROM vendors ORDER BY legal_name`)).map(toMaster);

export async function upsertMaster(s: Submission, at: string) {
  const f = s.form;
  const taxId = (f.country === "US" ? f.ein : f.country === "UK" ? f.crn : f.pan) ?? "";
  const bankCode = (f.country === "US" ? f.routing : f.country === "UK" ? f.sortCode : f.ifsc) ?? "";
  const existing = await one<{ id: string }>(`SELECT id FROM vendors WHERE tax_id = ?`, [taxId]);
  if (existing) {
    await run(`UPDATE vendors SET account_number = ?, bank_code = ?, bank_name = ?, source_submission_id = ?, approved_at = ? WHERE id = ?`,
      [f.accountNumber ?? "", bankCode, f.bankName ?? "", s.id, at, existing.id]);
    return;
  }
  await run(
    `INSERT INTO vendors (id, legal_name, country, tax_id, account_number, bank_code, bank_name, contact_name, contact_email, contact_phone, source_submission_id, approved_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [newId("ven"), f.legalName ?? "", f.country ?? "IN", taxId, f.accountNumber ?? "", bankCode, f.bankName ?? "", f.contactName ?? "", f.contactEmail ?? "", "", s.id, at],
  );
}
