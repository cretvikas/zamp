import { renderDoc } from "../packs/render";
import type { Scenario } from "../packs/scenarios";
import type { DocKind, FieldKey, VendorForm } from "../types";
import { all, newId, nowIso, run } from "./db";
import { audit, createDraft, docBytes, documentsFor, getSubmission, putDocument, type Submission } from "./repo";
import { checkCorrectionToken, consumeTokens } from "./tokens";

/** Builds a complete draft from a test pack, the same shape a real vendor produces. */
export async function draftFromScenario(s: Scenario, at: Date, emailOverride?: string): Promise<Submission> {
  const email = emailOverride ?? s.form.contactEmail!;
  const draft = await createDraft(email, at.toISOString());
  const form: VendorForm = { ...s.form, contactEmail: email };
  await run(`UPDATE submissions SET form = ?, step = 5 WHERE id = ?`, [JSON.stringify(form), draft.id]);
  for (const [kind, spec] of Object.entries(s.docs(at))) {
    const d = await renderDoc(spec);
    await putDocument(draft.id, kind as DocKind, d.filename, d.mime, d.data, at.toISOString());
  }
  return (await getSubmission(draft.id))!;
}

export interface Upload {
  kind: DocKind;
  filename: string;
  mime: string;
  data: Uint8Array;
}

export class CorrectionError extends Error {}

/**
 * Creates the linked resubmission. Anything outside the token's scope is refused, so a vendor cannot
 * quietly change a field that already passed. The token is spent here.
 */
export async function resubmit(rawToken: string, fields: Partial<VendorForm>, uploads: Upload[], now = new Date()) {
  const check = await checkCorrectionToken(rawToken, now);
  if (check.state !== "valid") throw new CorrectionError(`This link is ${check.state}.`);
  const prev = (await getSubmission(check.submissionId))!;

  const form: VendorForm = { ...prev.form };
  const changedFields: FieldKey[] = [];
  for (const [key, value] of Object.entries(fields) as [FieldKey, string][]) {
    if (!check.scope.fields.includes(key) || key === "contactEmail") throw new CorrectionError("That field cannot be changed from this link.");
    const next = (value ?? "").trim();
    if (next !== (form[key] ?? "")) {
      (form as Record<string, unknown>)[key] = next;
      changedFields.push(key);
    }
  }
  for (const u of uploads) {
    if (!check.scope.docs.includes(u.kind)) throw new CorrectionError("That document cannot be changed from this link.");
  }
  if (!changedFields.length && !uploads.length) throw new CorrectionError("Change at least one item before resubmitting.");

  const id = newId("sub");
  const at = now.toISOString();
  const changedDocs = uploads.map((u) => u.kind);
  await run(
    `INSERT INTO submissions (id, ref, attempt, previous_id, email, form, step, status, changed, created_at, updated_at) VALUES (?,?,?,?,?,?,5,'processing',?,?,?)`,
    [id, prev.ref, prev.attempt + 1, prev.id, prev.email, JSON.stringify(form), JSON.stringify({ fields: changedFields, docs: changedDocs }), at, at],
  );
  for (const d of await documentsFor(prev.id, true)) {
    if (!changedDocs.includes(d.kind)) {
      await run(
        `INSERT INTO documents (id, submission_id, kind, filename, mime, size, data, carried_from, created_at) VALUES (?,?,?,?,?,?,?,?,?)`,
        [newId("doc"), id, d.kind, d.filename, d.mime, d.size, docBytes(d), d.id, at],
      );
    }
  }
  for (const u of uploads) await putDocument(id, u.kind, u.filename, u.mime, u.data, at);
  await consumeTokens(prev.id, at);
  await run(`UPDATE submissions SET updated_at = ? WHERE id = ?`, [at, prev.id]);
  await audit({ submissionId: id, ref: prev.ref, actor: "vendor", action: "Correction link used", detail: `Changed: ${[...changedFields, ...changedDocs].join(", ")}`, at });
  return { id, ref: prev.ref, email: prev.email };
}

export async function outboxFor(email?: string) {
  const where = email ? `AND recipient = ?` : "";
  return all<Record<string, unknown>>(
    `SELECT c.*, s.ref FROM communications c JOIN submissions s ON s.id = c.submission_id
     WHERE c.type != 'admin_alert' AND c.send_state != 'suppressed' AND c.simulated = 1 ${where} ORDER BY c.created_at DESC, c.rowid DESC LIMIT 60`,
    email ? [email] : [],
  );
}

export { nowIso };
