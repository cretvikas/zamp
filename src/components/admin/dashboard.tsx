"use client";
import { ArrowUpRight, Bell, Inbox, Search, ShieldAlert, SlidersHorizontal } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { DocPreview } from "@/components/doc-preview";
import { FindingEvidence, RiskReasons, ScoreBar } from "@/components/evidence";
import { Simulated, StatusBadge } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/field";
import type { AlertCard, DisplayStatus, TableRow } from "@/lib/server/views";
import { cn, formatDate, timeAgo } from "@/lib/utils";
import { FlagActions, OverrideActions, RequestCorrection } from "./actions";
import { DetailDrawer } from "./drawer";

interface Data {
  table: TableRow[];
  alerts: AlertCard[];
  kpis: { total: number; approved: number; pendingVendor: number; pendingInternal: number; rejected: number; abandoned: number; neverOpened: number; openFlags: number };
}

type Filter = "all" | DisplayStatus | "pending_vendor_any" | "pending_internal_any";

function Kpis({ k, onPick, active }: { k: Data["kpis"]; onPick: (f: Filter) => void; active: Filter }) {
  const items: { label: string; value: number; filter: Filter; attention?: boolean; hint?: string }[] = [
    { label: "Total submissions", value: k.total, filter: "all" },
    { label: "Approved", value: k.approved, filter: "approved" },
    { label: "Pending, vendor", value: k.pendingVendor, filter: "pending_vendor_any" },
    { label: "Pending, internal", value: k.pendingInternal, filter: "pending_internal_any" },
    { label: "Rejected", value: k.rejected, filter: "rejected" },
    { label: "Abandoned", value: k.abandoned, filter: "abandoned" },
    { label: "Never opened link", value: k.neverOpened, filter: "unopened" },
    { label: "Open flags", value: k.openFlags, filter: "pending_internal_any", attention: k.openFlags > 0 },
  ];
  return (
    <ul aria-label="Summary. Each figure filters the table." className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-line sm:grid-cols-4 lg:grid-cols-8">
      {items.map((i) => (
        <li key={i.label} className="bg-surface">
          <button
            type="button" onClick={() => onPick(i.filter)} aria-pressed={active === i.filter && i.label !== "Open flags"}
            className="flex h-full w-full flex-col items-start gap-1 px-4 py-3 text-left transition-colors duration-100 hover:bg-surface-2"
          >
            <span className="text-xs text-ink-2">{i.label}</span>
            <span className={cn("tnum font-display text-[30px] leading-none", i.attention && "text-accent")}>{i.value}</span>
            {i.hint && <span className="text-[11px] text-ink-3">{i.hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Alert({ a, onHide, onShow, onOpen }: { a: AlertCard; onHide: () => void; onShow: () => void; onOpen: () => void }) {
  const lead = a.reviews[0];
  const bankChange = a.reviews.some((r) => r.ruleId === "R14");
  const hasR10 = a.reviews.find((r) => r.ruleId === "R10" && r.recommendedAction);
  return (
    <article className="vg-rise grid gap-4 rounded-xl border bg-surface p-4 shadow-card md:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold">
            <button type="button" onClick={onOpen} className="text-left hover:underline hover:decoration-line-strong hover:underline-offset-4">{a.vendor}</button>
          </h2>
          <span className="tnum font-mono text-xs text-ink-3">{a.ref}</span>
          {a.highRisk && <span className="inline-flex items-center gap-1 text-xs font-medium text-accent-ink"><ShieldAlert aria-hidden className="size-3.5" /> High risk</span>}
          <span className="text-xs text-ink-3">{timeAgo(a.at)}</span>
        </div>
        {a.flag ? (
          <div className="mt-3 grid gap-4 md:grid-cols-[176px_minmax(0,1fr)]">
            <div>
              <ScoreBar score={a.flag.score} />
              {a.flag.simulated && <Simulated label="Simulated heuristic" className="mt-1" />}
            </div>
            <RiskReasons reasons={a.flag.reasons} docs={a.docs} />
          </div>
        ) : (
          <div className="mt-2 space-y-2">
            <p className="text-[13px] text-ink">{lead.internal}</p>
            <FindingEvidence finding={lead} />
            {a.reviews.length > 1 && (
              <ul className="space-y-0.5 text-[13px] text-ink-2">
                {a.reviews.slice(1).map((r) => <li key={r.ruleId}>{r.internal}</li>)}
              </ul>
            )}
            {lead.recommendedAction && lead.ruleId !== "R14" && <p className="text-[13px]">Recommended: {lead.recommendedAction}</p>}
          </div>
        )}
        {a.fixSent && <p className="mt-2 text-xs text-ink-3">A correction email also went to the vendor for separate fixable items.</p>}
        {bankChange && <p className="mt-2 text-xs text-ink-3">No email went to the address on this submission. The suppression is on the record.</p>}
      </div>
      <div className="flex flex-row flex-wrap items-start gap-2 md:flex-col md:items-end">
        {a.flag ? <FlagActions id={a.id} vendor={a.vendor} onOptimistic={onHide} onRollback={onShow} /> : <OverrideActions id={a.id} vendor={a.vendor} bankChange={bankChange} />}
        {hasR10 && !a.flag && <RequestCorrection id={a.id} ruleId="R10" label="Request bank letter" />}
        <Button asChild size="sm" variant="ghost"><Link href={`/admin/runs/${a.id}`}>Open run <ArrowUpRight /></Link></Button>
      </div>
    </article>
  );
}

function matches(filter: Filter, r: TableRow) {
  if (filter === "all") return true;
  if (filter === "pending_vendor_any") return r.status === "pending_vendor" || r.status === "pending_both";
  if (filter === "pending_internal_any") return r.status === "pending_internal" || r.status === "pending_both";
  return r.status === filter;
}

export function Dashboard({ data }: { data: Data }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Filter>("all");
  const [country, setCountry] = useState("all");
  const [risk, setRisk] = useState("all");
  const [range, setRange] = useState("all");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const alerts = data.alerts.filter((a) => !hidden.has(a.id));
  const visibleAlerts = showAll ? alerts : alerts.slice(0, 3);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const cutoff = range === "all" ? 0 : Date.now() - Number(range) * 86_400_000;
    return data.table.filter((r) =>
      matches(status, r) &&
      (country === "all" || r.country === country) &&
      (risk === "all" || (risk === "flagged" ? r.flagged : r.highRisk)) &&
      new Date(r.updatedAt).getTime() >= cutoff &&
      (!needle || `${r.vendor} ${r.ref} ${r.contact} ${r.email}`.toLowerCase().includes(needle)));
  }, [data.table, q, status, country, risk, range]);
  const filtered = q || status !== "all" || country !== "all" || risk !== "all" || range !== "all";
  const clear = () => { setQ(""); setStatus("all"); setCountry("all"); setRisk("all"); setRange("all"); };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-4 py-6 md:px-8">
      <section aria-labelledby="queue-h">
        <div className="mb-3 flex items-baseline justify-between">
          <h1 id="queue-h" className="font-display text-[28px] leading-tight">
            {alerts.length ? `${alerts.length} ${alerts.length === 1 ? "case needs" : "cases need"} a person` : "Nothing needs you right now"}
          </h1>
          <span className="flex items-center gap-1 text-[13px] text-ink-3"><Bell aria-hidden className="size-3.5" /> Alert queue, newest first</span>
        </div>
        {alerts.length ? (
          <div className="space-y-3">
            {visibleAlerts.map((a) => (
              <Alert
                key={a.id} a={a} onOpen={() => setSelected(a.id)}
                onHide={() => setHidden((s) => new Set(s).add(a.id))}
                onShow={() => setHidden((s) => { const n = new Set(s); n.delete(a.id); return n; })}
              />
            ))}
            {alerts.length > 3 && (
              <Button variant="ghost" size="sm" onClick={() => setShowAll(!showAll)} aria-expanded={showAll}>
                {showAll ? "Show fewer" : `Show ${alerts.length - 3} more`}
              </Button>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed bg-surface p-8 text-center">
            <Inbox aria-hidden className="mx-auto size-5 text-ink-3" />
            <p className="mt-2 text-sm font-medium">The queue is clear</p>
            <p className="text-[13px] text-ink-3">Flags and internal reviews land here the moment a run raises them.</p>
          </div>
        )}
      </section>

      <Kpis k={data.kpis} active={status} onPick={setStatus} />

      <section aria-labelledby="table-h">
        <h2 id="table-h" className="sr-only">All vendors</h2>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-3 left-3 size-4 text-ink-3" />
            <Input aria-label="Search vendors" placeholder="Search vendor, reference or contact" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9 text-sm" />
          </div>
          <SlidersHorizontal aria-hidden className="ml-2 size-4 text-ink-3" />
          <div className="w-44"><NativeSelect aria-label="Filter by status" className="text-sm" value={status} onChange={(e) => setStatus(e.target.value as Filter)}>
            <option value="all">All statuses</option>
            <option value="approved">Approved</option>
            <option value="pending_vendor_any">Pending, vendor</option>
            <option value="pending_internal_any">Pending, internal</option>
            <option value="rejected">Rejected</option>
            <option value="abandoned">Abandoned</option>
            <option value="unopened">Never opened the link</option>
          </NativeSelect></div>
          <div className="w-36"><NativeSelect aria-label="Filter by country" className="text-sm" value={country} onChange={(e) => setCountry(e.target.value)}>
            <option value="all">All countries</option><option value="IN">India</option><option value="US">United States</option><option value="UK">United Kingdom</option>
          </NativeSelect></div>
          <div className="w-32"><NativeSelect aria-label="Filter by risk" className="text-sm" value={risk} onChange={(e) => setRisk(e.target.value)}>
            <option value="all">Any risk</option><option value="flagged">Risk flagged</option><option value="high">High risk</option>
          </NativeSelect></div>
          <div className="w-32"><NativeSelect aria-label="Filter by date" className="text-sm" value={range} onChange={(e) => setRange(e.target.value)}>
            <option value="all">Any time</option><option value="1">Last 24 hours</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option>
          </NativeSelect></div>
        </div>
        <div className="overflow-x-auto rounded-xl border bg-surface">
          <table className="w-full min-w-[880px] text-[13px]">
            <thead>
              <tr className="border-b text-left text-xs text-ink-3">
                <th scope="col" className="px-4 py-2 font-medium">Vendor</th>
                <th scope="col" className="px-2 py-2 font-medium">Status</th>
                <th scope="col" className="px-2 py-2 font-medium">Why</th>
                <th scope="col" className="px-2 py-2 text-right font-medium">Risk</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Updated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => setSelected(r.id)} className="cursor-pointer border-b transition-colors duration-100 last:border-0 hover:bg-surface-2/60">
                  <td className="max-w-[260px] px-4 py-2">
                    <button type="button" onClick={(e) => { e.stopPropagation(); setSelected(r.id); }} className="block max-w-full truncate text-left font-medium">{r.vendor}</button>
                    <span className="flex items-center gap-2 text-xs text-ink-3">
                      <span className="tnum font-mono">{r.ref}</span>
                      <span>{r.countryLabel}</span>
                      {r.attempt > 1 && <span>Attempt {r.attempt}</span>}
                    </span>
                  </td>
                  <td className="px-2 py-2"><StatusBadge status={r.status} /></td>
                  <td className="max-w-[360px] truncate px-2 py-2 text-ink-2" title={r.summary}>{r.summary}</td>
                  <td className="tnum px-2 py-2 text-right font-mono text-xs">
                    {r.score == null ? <span className="text-ink-3">—</span> : <span className={cn(r.flagged && r.verdict === "open" ? "font-medium text-accent-ink" : "text-ink-2")}>{r.score.toFixed(2)}</span>}
                    {r.highRisk && <ShieldAlert aria-label="High risk" className="ml-1 inline size-3.5 text-accent" />}
                  </td>
                  <td className="tnum px-4 py-2 text-right whitespace-nowrap text-ink-3">{formatDate(r.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && (
            <div className="p-8 text-center">
              <p className="text-sm font-medium">No vendors match these filters</p>
              {filtered && <Button variant="link" size="sm" onClick={clear}>Clear filters</Button>}
            </div>
          )}
        </div>
      </section>

      <DetailDrawer id={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
