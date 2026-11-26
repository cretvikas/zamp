/**
 * Whether the vendor ever opened their onboarding link. Drafts from before opened_at existed count
 * as opened once they show any progress past the email they asked with.
 */
export function linkOpened(s: { openedAt?: string | null; step: number; form: { legalName?: string; country?: string } }) {
  return !!s.openedAt || s.step > 1 || !!s.form.legalName || !!s.form.country;
}
