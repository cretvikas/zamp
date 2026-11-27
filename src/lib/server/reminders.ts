// One reminder for a vendor who starts the form and leaves it half done.
import { ABANDON_MINUTES, STEPS } from "../engine/config";
import { baseUrl, flush, recordComm } from "./comms";
import { all, one, run } from "./db";
import { audit, toSubmission, type Submission } from "./repo";
import { issueDraftToken } from "./tokens";

export const REMINDER_TYPES = ["reminder"] as const;
const DAILY_CAP = 100;

/** A nudge back to the step they reached. Only ever goes to the contact email they typed. */
export async function sendReminderFor(sub: Submission, opts: { automated: boolean; at?: Date }) {
  const at = opts.at ?? new Date();
  const url = `${baseUrl()}/onboard/${issueDraftToken(sub.id)}`;
  const name = (sub.form.contactName ?? "").split(" ")[0] || "there";
  const step = STEPS[Math.min(sub.step, 5) - 1]?.long.toLowerCase() ?? "the form";
  const m = {
    subject: `You did not finish your vendor form (Ref ${sub.ref})`,
    body: `Hi ${name}, you started registering ${sub.form.legalName || "as a vendor"} but did not finish.\n\nEverything you entered is saved. You stopped at step ${Math.min(sub.step, 5)}, ${step}, and the link below takes you straight back there.`,
    ctaUrl: url,
    ctaLabel: "Finish my form",
  };

  const id = await recordComm({ submissionId: sub.id, type: "reminder", recipient: sub.email, m, state: "queued", automated: opts.automated, at: at.toISOString() });
  await flush(id);
  await audit({
    submissionId: sub.id, ref: sub.ref, actor: opts.automated ? "system" : "admin",
    action: "Reminder sent: form not finished", at: at.toISOString(),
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
    `SELECT COUNT(*) AS n FROM communications WHERE type = 'reminder' AND automated = 1 AND created_at > ?`, [since],
  ))?.n ?? 0);
  if (sentToday >= DAILY_CAP) return { sent: 0, capped: true };

  const due = await all<Record<string, unknown>>(
    `SELECT s.* FROM submissions s
     WHERE s.status = 'draft' AND s.email <> '' AND s.updated_at < ?
       AND NOT EXISTS (SELECT 1 FROM communications c WHERE c.submission_id = s.id
                       AND c.type = 'reminder' AND c.created_at >= s.updated_at)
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
