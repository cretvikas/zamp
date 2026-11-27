"use client";
import { Inbox, Search, ShieldAlert, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { StatusBadge } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/overlays";
import type { TableRow } from "@/lib/server/views";
import { cn, formatDate } from "@/lib/utils";
import { DetailDrawer } from "./drawer";

interface Data {
  table: TableRow[];
  kpis: { total: number; approved: number; pendingVendor: number; pendingInternal: number; rejected: number; abandoned: number; openFlags: number };
}

/** The dashboard holds two lists: what a person has to decide, and who got through. */
const needsPerson = (r: TableRow) => r.status === "pending_internal" || r.status === "pending_both";
const isApproved = (r: TableRow) => r.status === "approved";

function Kpis({ k }: { k: Data["kpis"] }) {
  const items: { label: string; value: number; attention?: boolean }[] = [
    { label: "Total submissions", value: k.total },
    { label: "Approved", value: k.approved },
    { label: "Pending, vendor", value: k.pendingVendor },
    { label: "Pending, internal", value: k.pendingInternal },
    { label: "Rejected", value: k.rejected },
    { label: "Abandoned", value: k.abandoned },
    { label: "Open flags", value: k.openFlags, attention: k.openFlags > 0 },
  ];
  return (
    <ul aria-label="Summary" className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-line sm:grid-cols-4 lg:grid-cols-7">
      {items.map((i) => (
        <li key={i.label} className="flex flex-col items-start gap-1 bg-surface px-4 py-3">
          <span className="text-xs text-ink-2">{i.label}</span>
          <span className={cn("tnum font-display text-[30px] leading-none", i.attention && "text-accent")}>{i.value}</span>
        </li>
      ))}
    </ul>
  );
}

function VendorTable({
  rows, showStatus, dateLabel, empty, onOpen, onClear, filtered,
}: {
  rows: TableRow[]; showStatus: boolean; dateLabel: string; empty: string;
  onOpen: (id: string) => void; onClear: () => void; filtered: boolean;
}) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-surface">
      <table className={cn("w-full text-[13px]", showStatus ? "min-w-[880px]" : "min-w-[720px]")}>
        <thead>
          <tr className="border-b text-left text-xs text-ink-3">
            <th scope="col" className="px-4 py-2 font-medium">Vendor</th>
            {showStatus && <th scope="col" className="px-2 py-2 font-medium">Status</th>}
            <th scope="col" className="px-2 py-2 font-medium">Why</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">Risk</th>
            <th scope="col" className="px-4 py-2 text-right font-medium">{dateLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} onClick={() => onOpen(r.id)} className="cursor-pointer border-b transition-colors duration-100 last:border-0 hover:bg-surface-2/60">
              <td className="max-w-[260px] px-4 py-2">
                <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(r.id); }} className="block max-w-full truncate text-left font-medium">{r.vendor}</button>
                <span className="flex items-center gap-2 text-xs text-ink-3">
                  <span className="tnum font-mono">{r.ref}</span>
                  <span>{r.countryLabel}</span>
                  {r.attempt > 1 && <span>Attempt {r.attempt}</span>}
                </span>
              </td>
              {showStatus && <td className="px-2 py-2"><StatusBadge status={r.status} /></td>}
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
          <Inbox aria-hidden className="mx-auto size-5 text-ink-3" />
          <p className="mt-2 text-sm font-medium">{filtered ? "No vendors match these filters" : empty}</p>
          {filtered && <Button variant="link" size="sm" onClick={onClear}>Clear filters</Button>}
        </div>
      )}
    </div>
  );
}

export function Dashboard({ data }: { data: Data }) {
  const [q, setQ] = useState("");
  const [country, setCountry] = useState("all");
  const [risk, setRisk] = useState("all");
  const [range, setRange] = useState("all");
  const [selected, setSelected] = useState<string | null>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const cutoff = range === "all" ? 0 : Date.now() - Number(range) * 86_400_000;
    return data.table.filter((r) =>
      (country === "all" || r.country === country) &&
      (risk === "all" || (risk === "flagged" ? r.flagged : r.highRisk)) &&
      new Date(r.updatedAt).getTime() >= cutoff &&
      (!needle || `${r.vendor} ${r.ref} ${r.contact} ${r.email}`.toLowerCase().includes(needle)));
  }, [data.table, q, country, risk, range]);

  const review = rows.filter(needsPerson);
  const approved = rows.filter(isApproved);
  const filtered = !!q || country !== "all" || risk !== "all" || range !== "all";
  const clear = () => { setQ(""); setCountry("all"); setRisk("all"); setRange("all"); };

  return (
    <div className="mx-auto max-w-[1280px] space-y-8 px-4 py-6 md:px-8">
      <Kpis k={data.kpis} />

      <section aria-labelledby="table-h">
        <h2 id="table-h" className="sr-only">Vendors</h2>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search aria-hidden className="pointer-events-none absolute top-3 left-3 size-4 text-ink-3" />
            <Input aria-label="Search vendors" placeholder="Search vendor, reference or contact" value={q} onChange={(e) => setQ(e.target.value)} className="pl-9 text-sm" />
          </div>
          <SlidersHorizontal aria-hidden className="ml-2 size-4 text-ink-3" />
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

        <Tabs defaultValue="review">
          <TabsList className="mb-3">
            <TabsTrigger value="review">Needs a person <span className="tnum ml-1.5 font-mono text-xs text-ink-3">{review.length}</span></TabsTrigger>
            <TabsTrigger value="approved">Approved <span className="tnum ml-1.5 font-mono text-xs text-ink-3">{approved.length}</span></TabsTrigger>
          </TabsList>
          <TabsContent value="review">
            <VendorTable
              rows={review} showStatus dateLabel="Updated" empty="Nothing needs a person right now"
              onOpen={setSelected} onClear={clear} filtered={filtered}
            />
          </TabsContent>
          <TabsContent value="approved">
            <VendorTable
              rows={approved} showStatus={false} dateLabel="Approved" empty="No vendors approved yet"
              onOpen={setSelected} onClear={clear} filtered={filtered}
            />
          </TabsContent>
        </Tabs>
      </section>

      <DetailDrawer id={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
