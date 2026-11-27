import Link from "next/link";
import { Button } from "@/components/ui/button";
import { OnboardForm } from "@/components/vendor/onboard-form";
import { VendorShell } from "@/components/vendor/shell";
import { demoTools } from "@/lib/server/comms";
import { db } from "@/lib/server/db";
import { documentsFor, getSubmission, markOpened } from "@/lib/server/repo";
import { readDraftToken, statusToken } from "@/lib/server/tokens";

export const metadata = { title: "Onboarding" };

export default async function OnboardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await db();
  const id = readDraftToken(decodeURIComponent(token));
  const sub = id ? await getSubmission(id) : null;
  if (!sub) {
    return (
      <VendorShell>
        <h1 className="font-display text-[32px] leading-tight">This link does not work</h1>
        <p className="mt-1 text-ink-2">We could not find a form for this link. You can start a new one.</p>
        <Button asChild className="mt-4"><Link href="/onboard">Start a new form</Link></Button>
      </VendorShell>
    );
  }
  if (sub.status !== "draft") {
    return (
      <VendorShell>
        <h1 className="font-display text-[32px] leading-tight">You have already submitted</h1>
        <p className="mt-1 text-ink-2">Your reference is {sub.ref}.</p>
        <Button asChild className="mt-4"><Link href={`/status/${sub.ref}?t=${statusToken(sub.ref, sub.email)}`}>View status</Link></Button>
      </VendorShell>
    );
  }
  await markOpened(sub.id, sub.ref);
  const docs = await documentsFor(sub.id);
  return (
    <VendorShell>
      <OnboardForm
        id={sub.id} token={decodeURIComponent(token)} refId={sub.ref} initial={sub.form} initialStep={sub.step} demo={demoTools()}
        initialDocs={Object.fromEntries(docs.map((d) => [d.kind, { filename: d.filename, size: Number(d.size) }]))}
      />
    </VendorShell>
  );
}
