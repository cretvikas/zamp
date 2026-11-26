import { ArrowRight, Inbox as InboxIcon } from "lucide-react";
import Link from "next/link";
import { Simulated, Wordmark } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { db } from "@/lib/server/db";
import { outboxFor } from "@/lib/server/intake";
import { cn, formatDate } from "@/lib/utils";

export const metadata = { title: "Demo inbox" };
export const dynamic = "force-dynamic";

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ to?: string; m?: string }> }) {
  const { to, m } = await searchParams;
  await db();
  // Only mail for fictional test vendors is listed here. Messages to real people never are.
  const mail = await outboxFor(to);
  const open = mail.find((x) => x.id === m) ?? mail[0];
  const qs = (id: string) => `/inbox?${to ? `to=${encodeURIComponent(to)}&` : ""}m=${id}`;
  const cta = open?.cta_url ? new URL(open.cta_url as string) : null;

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-surface">
        <div className="mx-auto flex h-14 w-full max-w-[1120px] items-center justify-between gap-4 px-4 md:px-8">
          <Link href="/" aria-label="VendorGate home"><Wordmark /></Link>
          <Simulated label="Mail for the fictional test vendors" />
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-[1120px] flex-1 px-4 py-6 md:px-8">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-display text-[28px]">{to ? `Mail for ${to}` : "All vendor mail"}</h1>
          {to && <Button asChild variant="link" size="sm"><Link href="/inbox">Show all</Link></Button>}
        </div>
        {!mail.length ? (
          <div className="rounded-xl border border-dashed bg-surface p-8 text-center">
            <InboxIcon aria-hidden className="mx-auto size-5 text-ink-3" />
            <p className="mt-2 text-sm font-medium">No mail yet</p>
            <p className="text-[13px] text-ink-3">Messages appear here seconds after a submission is decided.</p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-[320px_minmax(0,1fr)]">
            <ul className="max-h-[72vh] overflow-y-auto rounded-xl border bg-surface">
              {mail.map((x) => (
                <li key={x.id as string} className="border-b last:border-0">
                  <Link href={qs(x.id as string)} aria-current={x.id === open?.id ? "true" : undefined} className={cn("block px-4 py-3 hover:bg-surface-2/60", x.id === open?.id && "bg-surface-2")}>
                    <span className="block truncate text-[13px] font-medium">{x.subject as string}</span>
                    <span className="flex justify-between gap-2 text-xs text-ink-3">
                      <span className="truncate">{x.recipient as string}</span>
                      <span className="tnum shrink-0">{formatDate(x.created_at as string)}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            {open && (
              <article className="rounded-xl border bg-surface p-6 shadow-card">
                <h2 className="font-display text-2xl leading-tight">{open.subject as string}</h2>
                <p className="mt-1 text-[13px] text-ink-3">VendorGate to {open.recipient as string} · {formatDate(open.created_at as string)}</p>
                <div className="mt-4 max-w-prose space-y-3 text-[15px] whitespace-pre-line">{open.body as string}</div>
                {cta && <Button asChild className="mt-4"><Link href={`${cta.pathname}${cta.search}`}>{open.cta_label as string} <ArrowRight /></Link></Button>}
              </article>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
