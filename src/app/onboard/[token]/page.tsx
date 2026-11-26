import Link from "next/link";
import { Button } from "@/components/ui/button";
import { OnboardForm } from "@/components/vendor/onboard-form";
import { VendorShell } from "@/components/vendor/shell";
import { demoTools } from "@/lib/server/comms";
import { db } from "@/lib/server/db";
import { createDraft, documentsFor, findDraft, markOpened } from "@/lib/server/repo";
import { readMagicToken, statusToken } from "@/lib/server/tokens";
import { all } from "@/lib/server/db";

export const metadata = { title: "Onboarding" };

export default async function OnboardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await db();
  const email = readMagicToken(token);
  if (!email) {
    return (
      <VendorShell>
        <h1 className="font-display text-[32px] leading-tight">This link has expired</h1>
        <p className="mt-1 text-ink-2">Onboarding links last 24 hours. Your saved details are safe. Ask for a new link to pick up where you left off.</p>
        <Button asChild className="mt-4"><Link href="/onboard">Send me a new link</Link></Button>
      </VendorShell>
    );
  }
  const draft = (await findDraft(email)) ?? null;
  if (!draft) {
    const last = (await all<{ ref: string }>(`SELECT ref FROM submissions WHERE email = ? ORDER BY created_at DESC LIMIT 1`, [email]))[0];
    if (last) {
      return (
        <VendorShell>
          <h1 className="font-display text-[32px] leading-tight">You have already submitted</h1>
          <p className="mt-1 text-ink-2">Your reference is {last.ref}.</p>
          <Button asChild className="mt-4"><Link href={`/status/${last.ref}?t=${statusToken(last.ref, email)}`}>View status</Link></Button>
        </VendorShell>
      );
    }
  }
  const sub = draft ?? (await createDraft(email));
  await markOpened(sub.id, sub.ref);
  const docs = await documentsFor(sub.id);
  return (
    <VendorShell>
      <OnboardForm
        id={sub.id} token={token} email={email} refId={sub.ref} initial={sub.form} initialStep={sub.step} demo={demoTools()}
        initialDocs={Object.fromEntries(docs.map((d) => [d.kind, { filename: d.filename, size: Number(d.size) }]))}
      />
    </VendorShell>
  );
}
