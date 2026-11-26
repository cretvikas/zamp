import { NextResponse } from "next/server";
import { baseUrl, flush, goesToDemoInbox, recordComm } from "@/lib/server/comms";
import { emailIssue } from "@/lib/engine/validators";
import { one } from "@/lib/server/db";
import { inBackground, sendDueReminders } from "@/lib/server/reminders";
import { createDraft, findDraft } from "@/lib/server/repo";
import { issueMagicToken } from "@/lib/server/tokens";

export async function POST(req: Request) {
  const { email: raw } = (await req.json()) as { email?: string };
  const email = (raw ?? "").trim().toLowerCase();
  const issue = emailIssue(email);
  if (issue) return NextResponse.json({ error: issue }, { status: 400 });
  const since = (ms: number) => new Date(Date.now() - ms).toISOString();
  const count = async (extra: string, args: string[]) =>
    Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM communications WHERE type = 'magic_link' ${extra}`, args))?.n ?? 0);
  // One overall daily cap keeps the public form from being used to flood mail from the sender account.
  if ((await count("AND created_at > ?", [since(86_400_000)])) >= 100) {
    return NextResponse.json({ error: "We have reached today's limit for new links. Please try again tomorrow." }, { status: 429 });
  }
  const draft = (await findDraft(email)) ?? (await createDraft(email));
  const url = `${baseUrl()}/onboard/${issueMagicToken(email)}`;
  const id = await recordComm({
    submissionId: draft.id, type: "magic_link", recipient: email, state: "queued",
    m: {
      subject: `Your VendorGate onboarding link (Ref ${draft.ref})`,
      body: "Use the secure link below to start your vendor onboarding. It proves this email is yours, and it expires in 24 hours.",
      ctaUrl: url, ctaLabel: "Start onboarding",
    },
  });
  await flush(id);
  inBackground(() => sendDueReminders());
  return NextResponse.json({ ok: true, ref: draft.ref, inbox: goesToDemoInbox(email) });
}
