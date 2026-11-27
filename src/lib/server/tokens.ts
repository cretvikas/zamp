import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { TOKEN_TTL_DAYS } from "../engine/config";
import type { DocKind, FieldKey } from "../types";
import { all, newId, one, run, pj } from "./db";

const DEV_SECRET = "vendorgate-local-development-secret";
const secret = () => {
  if (process.env.APP_SECRET) return process.env.APP_SECRET;
  if (process.env.VERCEL) throw new Error("APP_SECRET must be set on a deployment");
  return DEV_SECRET;
};

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
export const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");
export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function issueSigned(body: Record<string, unknown>) {
  const payload = b64(JSON.stringify(body));
  return `${payload}.${sign(payload)}`;
}
function readSigned<T>(token: string): T | null {
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !safeEqual(sig, sign(payload))) return null;
  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()) as T;
  } catch {
    return null;
  }
}

/**
 * Draft key: whoever holds it can edit that one draft. There is no sign-in, so this is what stops
 * a stranger from editing someone else's form by guessing its ID. It only works while the
 * submission is still a draft, so it needs no expiry.
 */
export const DRAFT_COOKIE = "vg_draft";
export function issueDraftToken(submissionId: string) {
  return issueSigned({ kind: "draft", sub: submissionId });
}
export function readDraftToken(token: string | null | undefined): string | null {
  if (!token) return null;
  const t = readSigned<{ kind: string; sub: string }>(token);
  return t && t.kind === "draft" && typeof t.sub === "string" ? t.sub : null;
}

/** Long-lived read token for the status page, bound to the reference and email. */
export const statusToken = (ref: string, email: string) => sign(`status:${ref}:${email.toLowerCase()}`).slice(0, 32);
export const verifyStatusToken = (ref: string, email: string, t: string) => safeEqual(statusToken(ref, email), t ?? "");

export interface CorrectionScope {
  fields: FieldKey[];
  docs: DocKind[];
}

/** Single-use signed token, stored only as a hash, scoped to the fields and documents that failed. */
export async function issueCorrectionToken(submissionId: string, email: string, scope: CorrectionScope, now = new Date()) {
  const expires = new Date(now.getTime() + TOKEN_TTL_DAYS * 86_400_000);
  const raw = issueSigned({ kind: "correct", sub: submissionId, email: email.toLowerCase(), n: randomBytes(9).toString("hex") });
  await run(
    `INSERT INTO correction_tokens (id, token_hash, submission_id, bound_email, scope, issued_at, expires_at) VALUES (?,?,?,?,?,?,?)`,
    [newId("tok"), sha256(raw), submissionId, email.toLowerCase(), JSON.stringify(scope), now.toISOString(), expires.toISOString()],
  );
  return raw;
}

export type TokenCheck =
  | { state: "valid"; submissionId: string; email: string; scope: CorrectionScope; expiresAt: string }
  | { state: "expired" | "spent"; submissionId: string; email: string }
  | { state: "invalid" };

export async function checkCorrectionToken(raw: string, now = new Date()): Promise<TokenCheck> {
  const body = readSigned<{ kind: string; sub: string; email: string }>(raw);
  if (!body || body.kind !== "correct") return { state: "invalid" };
  const row = await one<{ submission_id: string; bound_email: string; scope: string; expires_at: string; consumed_at: string | null }>(
    `SELECT submission_id, bound_email, scope, expires_at, consumed_at FROM correction_tokens WHERE token_hash = ?`,
    [sha256(raw)],
  );
  if (!row || row.bound_email !== body.email || row.submission_id !== body.sub) return { state: "invalid" };
  const base = { submissionId: row.submission_id, email: row.bound_email };
  if (row.consumed_at) return { state: "spent", ...base };
  if (new Date(row.expires_at) <= now) return { state: "expired", ...base };
  return { state: "valid", ...base, scope: pj(row.scope, { fields: [], docs: [] }), expiresAt: row.expires_at };
}

/** Resubmitting spends every live link for that attempt, so none can replay. */
export async function consumeTokens(submissionId: string, at = new Date().toISOString()) {
  await run(`UPDATE correction_tokens SET consumed_at = ? WHERE submission_id = ? AND consumed_at IS NULL`, [at, submissionId]);
}

export async function tokenRows(submissionId: string) {
  return all(`SELECT * FROM correction_tokens WHERE submission_id = ? ORDER BY issued_at`, [submissionId]);
}
