// Deterministic format and checksum validators. No model calls here.
export const clean = (s?: string | null) => (s ?? "").replace(/[\s-]/g, "").toUpperCase();

export const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
export const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const EIN_RE = /^\d{2}-\d{7}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const CRN_RE = /^([0-9]{8}|[A-Z]{2}[0-9]{6})$/;

const GST_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = GST_CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36];
}

export function gstinIssue(raw: string): string | null {
  const g = clean(raw);
  if (g.length !== 15) return "A GSTIN has 15 characters.";
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(g)) return "This GSTIN is not in the expected format.";
  if (g[14] !== gstinCheckChar(g.slice(0, 14))) return "The last character of this GSTIN does not check out. Please re-check it.";
  return null;
}

export function panIssue(raw: string): string | null {
  return PAN_RE.test(clean(raw)) ? null : "A PAN is 5 letters, 4 digits, then 1 letter.";
}
export function ifscIssue(raw: string): string | null {
  return IFSC_RE.test(clean(raw)) ? null : "An IFSC is 4 letters, a zero, then 6 letters or digits.";
}
export function einIssue(raw: string): string | null {
  return EIN_RE.test((raw ?? "").trim()) ? null : "An EIN looks like 12-3456789.";
}
export function routingIssue(raw: string): string | null {
  const r = clean(raw);
  if (!/^\d{9}$/.test(r)) return "A routing number has 9 digits.";
  const d = [...r].map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0 ? null : "This routing number does not check out. Please re-check it.";
}
export function crnIssue(raw: string): string | null {
  return CRN_RE.test(clean(raw)) ? null : "A company number is 8 digits, or 2 letters and 6 digits.";
}
export function sortCodeIssue(raw: string): string | null {
  return /^\d{6}$/.test(clean(raw)) ? null : "A sort code has 6 digits, like 20-00-00.";
}
export function ukVatIssue(raw: string): string | null {
  const v = clean(raw).replace(/^GB/, "");
  if (!/^\d{9}$/.test(v)) return "A UK VAT number is GB followed by 9 digits.";
  const d = [...v].map(Number);
  const weighted = d.slice(0, 7).reduce((s, n, i) => s + n * (8 - i), 0);
  const check = d[7] * 10 + d[8];
  const ok = (weighted + check) % 97 === 0 || (weighted + check + 55) % 97 === 0;
  return ok ? null : "This VAT number does not check out. Please re-check it.";
}
export function emailIssue(raw: string): string | null {
  return EMAIL_RE.test((raw ?? "").trim()) ? null : "Enter a valid email address.";
}

/** Inline, per-field validation shared by the form and the correction page. */
export const FIELD_VALIDATORS: Partial<Record<string, (v: string) => string | null>> = {
  pan: panIssue,
  gstin: gstinIssue,
  ifsc: ifscIssue,
  ein: einIssue,
  routing: routingIssue,
  crn: crnIssue,
  vat: ukVatIssue,
  sortCode: sortCodeIssue,
  contactEmail: emailIssue,
};
