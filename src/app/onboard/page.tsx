import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { VendorShell } from "@/components/vendor/shell";
import { db } from "@/lib/server/db";
import { getSubmission } from "@/lib/server/repo";
import { DRAFT_COOKIE, readDraftToken } from "@/lib/server/tokens";
import { StartDraft } from "./start-draft";

export const metadata = { title: "Start onboarding" };

export const dynamic = "force-dynamic";

export default async function OnboardStart() {
  // A browser that already has a draft open goes straight back to it.
  const token = (await cookies()).get(DRAFT_COOKIE)?.value;
  await db();
  const id = readDraftToken(token);
  const sub = id ? await getSubmission(id) : null;
  if (token && sub?.status === "draft") redirect(`/onboard/${token}`);
  return (
    <VendorShell>
      <h1 className="font-display text-[36px] leading-tight">Become a vendor</h1>
      <p className="mt-2 text-ink-2">It takes about ten minutes. You will need your tax and bank details and three documents. Your progress saves as you go.</p>
      <StartDraft />
    </VendorShell>
  );
}
