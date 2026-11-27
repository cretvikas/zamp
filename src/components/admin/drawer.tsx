"use client";
import { Dialog } from "radix-ui";
import { ArrowUpRight, Sparkles } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DocPreview } from "@/components/doc-preview";
import { OutcomeIcon, RiskReasons, ScoreBar, type DocRef } from "@/components/evidence";
import { Simulated, StatusBadge } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { SheetContent, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/overlays";
import { DOC_LABELS } from "@/lib/engine/config";
import { hasBankChange } from "@/lib/engine/rules";
import type { ReviewBrief } from "@/lib/server/review";
import type { RunDetail } from "@/lib/server/views";
import type { DocKind, Finding } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FlagActions, OverrideActions, ReminderButton } from "./actions";

function Skeleton() {
  return (
    <div className="space-y-4 p-6" aria-label="Loading vendor">
      <div className="vg-skeleton h-8 w-2/3 rounded" />
      <div className="vg-skeleton h-4 w-1/3 rounded" />
      <div className="vg-skeleton mt-8 h-48 rounded-lg" />
      <div className="vg-skeleton h-32 rounded-lg" />
    </div>
  );
}

interface Panel {
  kind: DocKind; documentId: string; mime: string; filename: string; confidence: number;
  rows: { label: string; submitted: string | null; extracted: string | null; match: boolean | null }[];
}

/**
 * The written brief. It is advisory and says so: the checks it describes are listed underneath it,
 * so the reviewer can disagree with the summary and still see everything it was written from.
 */
function Brief({ brief }: { brief: ReviewBrief }) {
  return (
    <section aria-labelledby="brief-h" className="rounded-lg border border-accent-line bg-surface-2/40 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="brief-h" className="flex items-center gap-1.5 text-[13px] font-medium">
          <Sparkles aria-hidden className="size-3.5" /> Why this needs you
        </h3>
        {brief.simulated && <Simulated label="Simulated summary" />}
        <span className="text-[11px] text-ink-3">Advisory. It decides nothing.</span>
      </div>
      <p className="mt-2 text-sm font-medium">{brief.headline}</p>
      <p className="mt-1 text-[13px] text-ink-2">{brief.detail}</p>
      {brief.checks.length > 0 && (
        <>
          <h4 className="mt-3 text-xs font-medium text-ink-2">Before you decide</h4>
          <ul className="mt-1 space-y-1">
            {brief.checks.map((c) => (
              <li key={c} className="flex gap-2 text-[13px]">
                <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ink-3" />
                <span>{c}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {brief.error && <p className="mt-2 text-[11px] text-ink-3">Model unavailable ({brief.error}), so this was written locally from the same findings.</p>}
    </section>
  );
}

export function DetailDrawer({ id, onClose }: { id: string | null; onClose: () => void }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    setDetail(null);
    setError(null);
    let alive = true;
    fetch(`/api/admin/detail/${id}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json()).error);
        return r.json();
      })
      .then((d) => alive && setDetail(d))
      .catch((e) => alive && setError(e.message || "This vendor could not be loaded."));
    return () => { alive = false; };
  }, [id]);

  const extraction = detail?.stages.find((s) => s.id === "extraction")?.payload as { docs?: Panel[] } | undefined;
  const brief = detail?.sub.status === "pending" ? detail.sub.reviewBrief : null;

  return (
    <Dialog.Root open={!!id} onOpenChange={(o) => !o && onClose()}>
      <SheetContent title={detail?.sub.form.legalName ?? "Vendor detail"}>
        {error ? (
          <div className="p-6"><p className="text-sm font-medium">That did not load</p><p className="text-[13px] text-ink-2">{error} Close this and try again.</p></div>
        ) : !detail ? <Skeleton /> : (
          <>
            <header className="border-b p-6 pr-12">
              <div className="flex items-center gap-2"><StatusBadge status={detail.status} /><span className="tnum font-mono text-xs text-ink-3">{detail.sub.ref}</span></div>
              <h2 className="mt-2 font-display text-2xl leading-tight">{detail.sub.form.legalName || detail.sub.email}</h2>
              <p className="text-[13px] text-ink-2">{detail.sub.decision?.summary ?? "No decision yet."}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {detail.risk?.flag && detail.risk.verdict === "open"
                  ? <FlagActions id={detail.sub.id} vendor={detail.sub.form.legalName ?? ""} />
                  : detail.sub.status === "pending" && <OverrideActions id={detail.sub.id} vendor={detail.sub.form.legalName ?? ""} bankChange={hasBankChange(detail.findings)} />}
                {detail.status === "abandoned" && <ReminderButton id={detail.sub.id} label="Send form reminder" />}
              </div>
            </header>
            <Tabs defaultValue="why" className="flex min-h-0 flex-1 flex-col">
              <TabsList className="px-6 pt-4">
                <TabsTrigger value="why">Why it needs you</TabsTrigger>
                <TabsTrigger value="compare">Extracted vs submitted</TabsTrigger>
              </TabsList>
              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                <TabsContent value="why" className="space-y-6">
                  {brief ? <Brief brief={brief} /> : (
                    <p className="text-[13px] text-ink-2">
                      {detail.events.length ? detail.sub.decision?.summary ?? "No decision yet." : `No run yet. This vendor stopped at step ${detail.sub.step} of the form.`}
                    </p>
                  )}
                  {detail.risk?.flag && (
                    <section className="max-w-md space-y-3">
                      <h3 className="flex items-center gap-2 text-[13px] font-medium">
                        Risk read {detail.risk.simulated && <Simulated label="Simulated heuristic" />}
                        <span className="font-normal text-ink-3 capitalize">{detail.risk.verdict}</span>
                      </h3>
                      <ScoreBar score={detail.risk.score} />
                      <RiskReasons reasons={detail.risk.reasons} docs={detail.docs as DocRef[]} />
                      {detail.risk.dismissalReason && <p className="text-[13px] text-ink-2">Dismissed: {detail.risk.dismissalReason}</p>}
                    </section>
                  )}
                  {detail.findings.length > 0 && (
                    <section>
                      <h3 className="text-[13px] font-medium">The checks this is based on</h3>
                      <ul className="mt-1">
                        {detail.findings.map((f: Finding) => (
                          <li key={f.ruleId} className="flex gap-2 border-b py-2 text-[13px] last:border-0">
                            <OutcomeIcon outcome={f.outcome} className="mt-0.5" />
                            <span className="min-w-0 flex-1">
                              <span className="font-medium">{f.title}</span>
                              <span className="block text-ink-2">{f.internal}</span>
                              {f.recommendedAction && <span className="block text-ink">Recommended: {f.recommendedAction}</span>}
                            </span>
                            <span className="font-mono text-[11px] text-ink-3">{f.ruleId}</span>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </TabsContent>
                <TabsContent value="compare" className="space-y-6">
                  {extraction?.docs?.length ? extraction.docs.map((d) => (
                    <section key={d.kind} className="grid grid-cols-[96px_minmax(0,1fr)] gap-4">
                      <DocPreview id={d.documentId} mime={d.mime} alt={d.filename} />
                      <table className="w-full table-fixed self-start text-[13px]">
                        <caption className="mb-1 text-left font-medium">{DOC_LABELS[d.kind]}</caption>
                        <tbody>
                          {d.rows.map((r) => (
                            <tr key={r.label} className="border-t align-top">
                              <th scope="row" className="w-[30%] py-1 pr-2 text-left font-normal text-ink-2">{r.label}</th>
                              <td className="py-1 pr-2 break-words">{r.submitted ?? "—"}</td>
                              <td className={cn("py-1 break-words", r.match === false && "font-medium text-accent-ink")}>{r.extracted ?? "—"}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </section>
                  )) : <p className="text-[13px] text-ink-2">Nothing has been extracted yet.</p>}
                </TabsContent>
              </div>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Dialog.Root>
  );
}
