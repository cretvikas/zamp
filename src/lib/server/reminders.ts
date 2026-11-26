// Reminders for vendors who stall: one for a link never opened, one for a form left half done.
import { linkOpened } from "../drafts";
import { ABANDON_MINUTES, STEPS } from "../engine/config";
import { baseUrl, flush, recordComm } from "./comms";
import { all, one, run } from "./db";
import { audit, toSubmission, type Submission } from "./repo";
import { issueMagicToken } from "./tokens";

export const REMINDER_TYPES = ["reminder", "link_reminder"] as const;
const DAILY_CAP = 100;

/** Never opened: a reply in the thread of the original link email. Left half done: a nudge back to the step they reached. */
export async function sendReminderFor(sub: Submission, opts: { automated: boolean; at?: Date }) {
  const at = opts.at ?? new Date();
  const url = `${baseUrl()}/onboard/${issueMagicToken(sub.email, at.getTime())}`;
  const opened = linkOpened(sub);
  let inReplyTo: string | null = null;
  let m: { subject: string; body: string; ctaUrl: string; ctaLabel: string };

  if (!opened) {
    const original = await one<{ subject: string; provider_message_id: string | null; simulated: number }>(
      `SELECT subject, provider_message_id, simulated FROM communications WHERE submission_id = ? AND type = 'magic_link' ORDER BY created_at DESC LIMIT 1`,
      [sub.id],
    );
    // A real provider message ID lets the mail client file this reply under the original email.
    if (original?.provider_message_id && !Number(original.simulated)) inReplyTo = original.provider_message_id;
    const subject = original?.subject ?? `Your VendorGate onboarding link (Ref ${sub.ref})`;
    m = {
      subject: subject.startsWith("Re: ") ? subject : `Re: ${subject}`,
      body: "Just checking in. You asked for a link to register as a vendor, but have not opened it yet.\n\nIt takes about ten minutes, and you will need your tax and bank details and three documents. The link below is fresh and works for 24 hours.",
      ctaUrl: url,
      ctaLabel: "Start registering",
    };
  } else {
    const name = (sub.form.contactName ?? "").split(" ")[0] || "there";
    const step = STEPS[Math.min(sub.step, 5) - 1]?.long.toLowerCase() ?? "the form";
    m = {
      subject: `You did not finish your vendor form (Ref ${sub.ref})`,
      body: `Hi ${name}, you started registering ${sub.form.legalName || "as a vendor"} but did not finish.\n\nEverything you entered is saved. You stopped at step ${Math.min(sub.step, 5)}, ${step}, and the link below takes you straight back there.`,
      ctaUrl: url,
      ctaLabel: "Finish my form",
    };
  }

  const type = opened ? "reminder" : "link_reminder";
  const id = await recordComm({ submissionId: sub.id, type, recipient: sub.email, m, state: "queued", automated: opts.automated, at: at.toISOString() });
  if (inReplyTo) await run(`UPDATE communications SET in_reply_to = ? WHERE id = ?`, [inReplyTo, id]);
  await flush(id);
  await audit({
    submissionId: sub.id, ref: sub.ref, actor: opts.automated ? "system" : "admin",
    action: opened ? "Reminder sent: form not finished" : "Reminder sent: link never opened", at: at.toISOString(),
  });
  return id;
}

/**
 * Sends each stalled vendor one reminder per stall. A vendor who comes back and stalls again counts
 * as a new stall, because any activity moves updated_at past the earlier reminder.
 */
export async function sendDueReminders(now = new Date()) {
  const cutoff = new Date(now.getTime() - ABANDON_MINUTES * 60_000).toISOString();
  const since = new Date(now.getTime() - 86_400_000).toISOString();
  const sentToday = Number((await one<{ n: number }>(
    `SELECT COUNT(*) AS n FROM communications WHERE type IN ('reminder','link_reminder') AND automated = 1 AND created_at > ?`, [since],
  ))?.n ?? 0);
  if (sentToday >= DAILY_CAP) return { sent: 0, capped: true };

  const due = await all<Record<string, unknown>>(
    `SELECT s.* FROM submissions s
     WHERE s.status = 'draft' AND s.updated_at < ?
       AND NOT EXISTS (SELECT 1 FROM communications c WHERE c.submission_id = s.id
                       AND c.type IN ('reminder','link_reminder') AND c.created_at >= s.updated_at)
     ORDER BY s.updated_at LIMIT ?`,
    [cutoff, Math.min(20, DAILY_CAP - sentToday)],
  );
  for (const row of due) await sendReminderFor(toSubmission(row), { automated: true, at: now });
  return { sent: due.length, capped: false };
}

/** Runs work after the response on Vercel, and inline elsewhere. Never in tests, which call it directly. */
export function inBackground(fn: () => Promise<unknown>) {
  if (process.env.VITEST) return;
  import("next/server")
    .then(({ after }) => after(() => fn().catch(() => {})))
    .catch(() => void fn().catch(() => {}));
}
