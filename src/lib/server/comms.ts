import nodemailer from "nodemailer";
import { planComms, type CommPlanItem } from "../engine/decide";
import { fixInvariantViolation } from "../engine/rules";
import { RATE_LIMIT_MINUTES, TOKEN_TTL_DAYS } from "../engine/config";
import type { Decision, DocKind, FieldKey, Finding, VendorForm } from "../types";
import { all, j, newId, nowIso, one, run } from "./db";
import { issueCorrectionToken, statusToken, type CorrectionScope } from "./tokens";

export const baseUrl = () => (process.env.PUBLIC_BASE_URL || "http://localhost:3100").replace(/\/$/, "");
export const statusUrl = (ref: string, email: string) => `${baseUrl()}/status/${ref}?t=${statusToken(ref, email)}`;
const gmailUser = () => process.env.GMAIL_USER?.trim() || "";
const gmailPassword = () => (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s/g, "");
const hasGmail = () => !!gmailUser() && !!gmailPassword();
export const emailIsReal = () => hasGmail() || !!process.env.RESEND_API_KEY;
const redirectTo = () => process.env.EMAIL_REDIRECT_TO?.trim() || "";
/** Test-pack helpers stay on for a reviewer demo. */
export const demoTools = () => !emailIsReal() || !!redirectTo() || process.env.DEMO_TOOLS === "true";
/** The test vendors use reserved .example addresses, which no real inbox can receive. */
const isFictional = (to: string) => /\.example$/i.test(to.trim());
/** True when this recipient's mail stays in the in-app Demo inbox instead of reaching a provider. */
export const goesToDemoInbox = (to: string) => !emailIsReal() || (isFictional(to) && !redirectTo());

const TEMPLATE_VERSION = "2026-11-a";
const firstName = (form: VendorForm) => (form.contactName ?? "there").split(" ")[0];

export function scopeFrom(fixes: Finding[]): CorrectionScope {
  const fields = new Set<FieldKey>();
  const docs = new Set<DocKind>();
  for (const f of fixes) {
    f.reopenFields?.forEach((x) => fields.add(x));
    f.reopenDocs?.forEach((x) => docs.add(x));
  }
  return { fields: [...fields], docs: [...docs] };
}

interface Rendered {
  subject: string;
  body: string;
  ctaUrl?: string;
  ctaLabel?: string;
}

/** Built from the structured FIX findings. REVIEW findings and risk reasons are not passed in at all. */
export function fixEmail(ref: string, form: VendorForm, messages: string[], url: string): Rendered {
  const items = messages.length === 1
    ? `Before we can approve, we need one thing.\n\n${messages[0]}`
    : `Before we can approve, we need ${messages.length} things.\n\n${messages.map((m, i) => `${i + 1}. ${m}`).join("\n\n")}`;
  return {
    subject: `Action needed on your onboarding (Ref ${ref})`,
    body: `Hi ${firstName(form)}, thanks for submitting your details. ${items}\n\nThe secure link below opens only what needs fixing and expires in ${TOKEN_TTL_DAYS} days.`,
    ctaUrl: url,
    ctaLabel: messages.length > 1 ? "Fix these now" : "Fix this now",
  };
}
export function holdingEmail(ref: string, form: VendorForm, url: string): Rendered {
  return {
    subject: `We have received your onboarding (Ref ${ref})`,
    body: `Hi ${firstName(form)}, we have received your details and your submission is under review. You can expect to hear from us within 2 business days. Your reference is ${ref}.`,
    ctaUrl: url,
    ctaLabel: "View status",
  };
}
export function approvalEmail(ref: string, form: VendorForm, url: string): Rendered {
  return {
    subject: `You are approved as a vendor (Ref ${ref})`,
    body: `Hi ${firstName(form)}, good news: ${form.legalName} is approved and has been added to our vendor records. There is nothing more you need to do.`,
    ctaUrl: url,
    ctaLabel: "View status",
  };
}
export function rejectionEmail(ref: string, form: VendorForm, reason: string, url: string): Rendered {
  return {
    subject: `An update on your onboarding (Ref ${ref})`,
    body: `Hi ${firstName(form)}, we are not able to proceed with ${form.legalName}. ${reason}`,
    ctaUrl: url,
    ctaLabel: "View status",
  };
}
export function adminAlert(ref: string, form: VendorForm, decision: Decision, fixSent: boolean): Rendered {
  const lines = decision.reviews.map((r) => `- ${r.internal}`);
  return {
    subject: `Review needed: ${form.legalName} (${ref})`,
    body: `${lines.join("\n")}${fixSent ? "\n\nA correction email also went to the vendor for separate fixable items." : ""}`,
  };
}

/** Real provider call, or the labelled in-app stand-in. */
export async function deliver(to: string, m: { subject: string; body: string; ctaUrl?: string | null; ctaLabel?: string | null; inReplyTo?: string | null }) {
  if (goesToDemoInbox(to)) return { id: `sim_${crypto.randomUUID().slice(0, 12)}`, state: "delivered" as const, simulated: true };
  // Demo vendors use fictional addresses, so a demo sends everything to one real inbox.
  const redirect = redirectTo();
  const note = redirect ? `Demo redirect. This message was addressed to ${to}.\n\n` : "";
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.55;color:#16191d;max-width:560px">
${(note + m.body).split("\n\n").map((p) => `<p>${p.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("")}
${m.ctaUrl ? `<p><a href="${m.ctaUrl}" style="display:inline-block;background:#16191d;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${m.ctaLabel}</a></p>` : ""}
</div>`;
  const text = note + m.body + (m.ctaUrl ? `\n\n${m.ctaUrl}` : "");
  if (hasGmail()) {
    const mail = nodemailer.createTransport({
      host: "smtp.gmail.com", port: 465, secure: true,
      auth: { user: gmailUser(), pass: gmailPassword() },
      connectionTimeout: 15_000,
    });
    const thread = m.inReplyTo ? { inReplyTo: m.inReplyTo, references: [m.inReplyTo] } : {};
    const sent = await mail.sendMail({ from: `VendorGate <${gmailUser()}>`, to: redirect || to, subject: m.subject, text, html, ...thread });
    return { id: sent.messageId, state: "sent" as const, simulated: false };
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: redirect || to, subject: m.subject, text, html, ...(m.inReplyTo ? { headers: { "In-Reply-To": m.inReplyTo, References: m.inReplyTo } } : {}) }),
  });
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(`Provider responded ${res.status}${detail?.message ? `: ${detail.message}` : ""}`);
  }
  const data = (await res.json()) as { id: string };
  return { id: data.id, state: "sent" as const, simulated: false };
}

interface CommRow {
  id: string; recipient: string; subject: string; body: string; cta_url: string | null; cta_label: string | null; in_reply_to: string | null;
}

/** Drains one queued row. A provider outage delays the email instead of failing the submission. */
export async function flush(commId: string, tries = 3): Promise<string> {
  const row = await one<CommRow>(`SELECT * FROM communications WHERE id = ? AND send_state IN ('queued','retrying')`, [commId]);
  if (!row) return "skipped";
  for (let i = 0; i < tries; i++) {
    try {
      const out = await deliver(row.recipient, { subject: row.subject, body: row.body, ctaUrl: row.cta_url, ctaLabel: row.cta_label, inReplyTo: row.in_reply_to });
      await run(
        `UPDATE communications SET send_state = ?, provider_message_id = ?, simulated = ?, sent_at = ? WHERE id = ?`,
        [out.state, out.id, out.simulated ? 1 : 0, nowIso(), commId],
      );
      return out.state;
    } catch {
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 400 * 2 ** i));
    }
  }
  await run(`UPDATE communications SET send_state = 'retrying' WHERE id = ?`, [commId]);
  return "retrying";
}

/** Picks up sends a provider outage left behind, so the outage delays them instead of losing them. */
export async function retryStuck() {
  const rows = await all<{ id: string }>(`SELECT id FROM communications WHERE send_state = 'retrying' LIMIT 10`);
  await Promise.all(rows.map((r) => flush(r.id, 1)));
}

async function nextAttempt(submissionId: string, type: string) {
  const r = await one<{ n: number }>(`SELECT COALESCE(MAX(attempt), 0) + 1 AS n FROM communications WHERE submission_id = ? AND type = ?`, [submissionId, type]);
  return r?.n ?? 1;
}

export async function recordComm(opts: {
  submissionId: string; type: string; recipient: string; m?: Rendered; state: string; scope?: CorrectionScope;
  suppression?: string; automated?: boolean; at?: string; simulated?: boolean;
}) {
  const id = newId("msg");
  const attempt = await nextAttempt(opts.submissionId, opts.type);
  await run(
    `INSERT INTO communications (id, submission_id, type, recipient, template_version, subject, body, cta_url, cta_label, scope, send_state, suppression_reason, attempt, automated, simulated, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, opts.submissionId, opts.type, opts.recipient, TEMPLATE_VERSION, opts.m?.subject ?? null, opts.m?.body ?? null,
      opts.m?.ctaUrl ?? null, opts.m?.ctaLabel ?? null, j(opts.scope), opts.state, opts.suppression ?? null, attempt,
      opts.automated === false ? 0 : 1, opts.simulated || !emailIsReal() ? 1 : 0, opts.at ?? nowIso()],
  );
  return id;
}

/** One automated vendor message per submission per 10 minutes. Suppressed sends stay on the record. */
export async function rateLimited(submissionId: string, at: Date) {
  const since = new Date(at.getTime() - RATE_LIMIT_MINUTES * 60_000).toISOString();
  const r = await one(
    `SELECT id FROM communications WHERE submission_id = ? AND automated = 1 AND type IN ('fix','holding','approval','rejection')
     AND send_state IN ('queued','sent','delivered','retrying') AND created_at > ? LIMIT 1`,
    [submissionId, since],
  );
  return !!r;
}

export interface SentSummary {
  id: string;
  type: CommPlanItem["type"];
  state: string;
  recipient: string;
  subject?: string;
  body?: string;
  ctaLabel?: string;
  scope?: CorrectionScope;
  suppressionReason?: string;
  simulated?: boolean;
}

export async function dispatch(opts: {
  submissionId: string; ref: string; email: string; form: VendorForm; decision: Decision; findings: Finding[]; at: Date;
  /** Seed data. The message is recorded but never reaches a provider. */
  offline?: boolean;
}): Promise<SentSummary[]> {
  const { submissionId, ref, email, form, decision, findings, at } = opts;
  const out: SentSummary[] = [];
  const plan = planComms(decision, findings);
  const hold = process.env.HOLD_VENDOR_EMAILS === "true";
  const when = at.toISOString();

  for (const item of plan) {
    if (item.action === "suppress") {
      const id = await recordComm({ submissionId, type: item.type, recipient: email, state: "suppressed", suppression: item.suppressionReason, at: when });
      out.push({ id, type: item.type, state: "suppressed", recipient: email, suppressionReason: item.suppressionReason });
      continue;
    }
    if (item.type === "admin_alert") {
      const m = adminAlert(ref, form, decision, plan.some((p) => p.type === "fix" && p.action === "send"));
      const id = await recordComm({ submissionId, type: "admin_alert", recipient: "Alert queue", m, state: "delivered", at: when });
      out.push({ id, type: "admin_alert", state: "delivered", recipient: "Alert queue", subject: m.subject, body: m.body });
      continue;
    }

    if (await rateLimited(submissionId, at)) {
      const reason = `Rate limit: one automated message per submission per ${RATE_LIMIT_MINUTES} minutes.`;
      const id = await recordComm({ submissionId, type: item.type, recipient: email, state: "suppressed", suppression: reason, at: when });
      out.push({ id, type: item.type, state: "suppressed", recipient: email, suppressionReason: reason });
      continue;
    }

    const status = statusUrl(ref, email);
    let m: Rendered;
    let scope: CorrectionScope | undefined;
    if (item.type === "fix") {
      for (const f of decision.fixes) {
        const bad = fixInvariantViolation(f);
        if (bad) throw new Error(`C11 violated: ${bad}`);
      }
      scope = scopeFrom(decision.fixes);
      const token = await issueCorrectionToken(submissionId, email, scope, at);
      m = fixEmail(ref, form, decision.fixes.map((f) => f.vendorMessage!), `${baseUrl()}/correct/${token}`);
    } else if (item.type === "holding") {
      m = holdingEmail(ref, form, status);
    } else if (item.type === "approval") {
      m = approvalEmail(ref, form, status);
    } else {
      const reason = decision.blocks[0]?.vendorMessage ?? "This decision cannot be corrected by resubmitting.";
      m = rejectionEmail(ref, form, reason, status);
    }

    const state = opts.offline ? "delivered" : hold && item.type === "fix" ? "held" : "queued";
    const id = await recordComm({ submissionId, type: item.type, recipient: email, m, state, scope, at: when, simulated: opts.offline });
    const final = state === "queued" ? await flush(id) : state;
    out.push({ id, type: item.type, state: final, recipient: email, subject: m.subject, body: m.body, ctaLabel: m.ctaLabel, scope, simulated: opts.offline || goesToDemoInbox(email) });
  }
  return out;
}

export async function commsFor(submissionIds: string[]) {
  if (!submissionIds.length) return [];
  return all(`SELECT * FROM communications WHERE submission_id IN (${submissionIds.map(() => "?").join(",")}) ORDER BY created_at, rowid`, submissionIds);
}
