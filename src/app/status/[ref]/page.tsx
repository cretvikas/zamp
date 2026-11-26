import { VendorShell } from "@/components/vendor/shell";
import { StatusLive } from "@/components/vendor/status-live";
import { vendorStatus } from "@/lib/server/views";

export const metadata = { title: "Your status" };
export const dynamic = "force-dynamic";

export default async function StatusPage({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ t?: string }> }) {
  const { ref } = await params;
  const { t = "" } = await searchParams;
  const view = await vendorStatus(ref, t);
  return (
    <VendorShell>
      {view ? <StatusLive initial={view} token={t} /> : (
        <>
          <h1 className="font-display text-[32px] leading-tight">We could not open this page</h1>
          <p className="mt-1 text-ink-2">The link may be incomplete. Open it again from your email.</p>
        </>
      )}
    </VendorShell>
  );
}
