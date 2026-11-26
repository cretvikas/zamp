"use client";
import { Dialog } from "radix-ui";
import { ArrowUpRight, Check, MailX } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { DocPreview } from "@/components/doc-preview";
import { OutcomeIcon, RiskReasons, ScoreBar, type DocRef } from "@/components/evidence";
import { Simulated, StatusBadge } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { SheetContent, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/overlays";
import { linkOpened } from "@/lib/drafts";
import { DOC_LABELS } from "@/lib/engine/config";
import type { RunDetail } from "@/lib/server/views";
import type { DocKind, Finding } from "@/lib/types";
import { cn, formatDate, formatDuration } from "@/lib/utils";
import { OverrideActions, ReminderButton } from "./actions";
import { MessageCard } from "./run-view";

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
  const sent = (detail?.comms ?? []) as Record<string, string>[];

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
                {detail.events.length > 0 && <Button asChild size="sm"><Link href={`/admin/runs/${detail.sub.id}`}>Open run view <ArrowUpRight /></Link></Button>}
                {detail.sub.status === "pending" && <OverrideActions id={detail.sub.id} vendor={detail.sub.form.legalName ?? ""} bankChange={detail.findings.some((f) => f.ruleId === "R14" && f.outcome === "review")} />}
                {(detail.status === "abandoned" || detail.status === "unopened") && <ReminderButton id={detail.sub.id} label={detail.status === "unopened" ? "Send link reminder" : "Send form reminder"} />}
              </div>
            </header>
            <Tabs defaultValue="timeline" className="flex min-h-0 flex-1 flex-col">
              <TabsList className="px-6 pt-4">
                <TabsTrigger value="timeline">Timeline</TabsTrigger>
                <TabsTrigger value="rules">Rules</TabsTrigger>
                <TabsTrigger value="compare">Extracted vs submitted</TabsTrigger>
                <TabsTrigger value="comms">Messages</TabsTrigger>
                <TabsTrigger value="audit">Audit log</TabsTrigger>
              </TabsList>
              <div className="min-h-0 flex-1 overflow-y-auto p-6">
                <TabsContent value="timeline">
                  {detail.events.length ? (
                    <ol className="space-y-1">
                      {detail.stages.map((s) => (
                        <li key={s.id} className="grid grid-cols-[20px_minmax(0,1fr)_auto] items-start gap-2 py-1 text-[13px]">
                          {s.state === "passed" ? <Check aria-hidden className="mt-0.5 size-4" strokeWidth={2.5} /> : <OutcomeIcon outcome={s.state === "warning" ? "review" : s.state === "failed" ? "fix" : "na"} className="mt-0.5" />}
                          <span><span className="font-medium">{s.title}</span><span className="block text-ink-2">{s.summary ?? "Not reached."}</span></span>
                          <span className="tnum font-mono text-xs text-ink-3">{formatDuration(s.durationMs)}</span>
                        </li>
                      ))}
                    </ol>
                  ) : <p className="text-[13px] text-ink-2">{linkOpened(detail.sub) ? `No run yet. This vendor stopped at step ${detail.sub.step} of the form.` : "This vendor asked for an onboarding link but never opened it."}</p>}
                  {detail.risk && (
                    <section className="mt-6 max-w-md space-y-3">
                      <h3 className="flex items-center gap-2 text-[13px] font-medium">Risk read {detail.risk.simulated && <Simulated label="Simulated heuristic" />} <span className="font-normal text-ink-3 capitalize">{detail.risk.flag ? detail.risk.verdict : ""}</span></h3>
                      <ScoreBar score={detail.risk.score} />
                      <RiskReasons reasons={detail.risk.reasons} docs={detail.docs as DocRef[]} />
                      {detail.risk.dismissalReason && <p className="text-[13px] text-ink-2">Dismissed: {detail.risk.dismissalReason}</p>}
                    </section>
                  )}
                </TabsContent>
                <TabsContent value="rules">
                  {detail.findings.length ? (
                    <ul>
                      {detail.findings.map((f: Finding) => (
                        <li key={f.ruleId} className="flex gap-2 border-b py-2 text-[13px] last:border-0">
                          <OutcomeIcon outcome={f.outcome} className="mt-0.5" />
                          <span className="min-w-0 flex-1"><span className="font-medium">{f.title}</span><span className="block text-ink-2">{f.internal}</span></span>
                          <span className="font-mono text-[11px] text-ink-3">{f.ruleId}</span>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="text-[13px] text-ink-2">Rules have not run.</p>}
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
                <TabsContent value="comms" className="space-y-2">
                  {sent.length ? sent.map((c) => (
                    <div key={c.id}>
                      <p className="mb-1 text-xs text-ink-3 tnum">{formatDate(c.created_at)}</p>
                      <MessageCard simulated={!!Number(c.simulated)} m={{
                        type: c.type, state: c.send_state, recipient: c.recipient, subject: c.subject, body: c.body,
                        ctaLabel: c.cta_label, suppressionReason: c.suppression_reason,
                      }} />
                    </div>
                  )) : (
                    <p className="flex items-center gap-2 text-[13px] text-ink-2"><MailX aria-hidden className="size-4" /> Nothing has been sent.</p>
                  )}
                </TabsContent>
                <TabsContent value="audit">
                  <ol>
                    {(detail.audit as Record<string, string>[]).map((a) => (
                      <li key={a.id} className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 border-b py-2 text-[13px] last:border-0">
                        <span className="tnum text-xs text-ink-3">{formatDate(a.at)}</span>
                        <span>
                          <span className="font-medium">{a.action}</span> <span className="text-ink-3">by {a.actor}</span>
                          {a.to_status && <span className="block text-xs text-ink-2">{a.from_status} to {a.to_status}</span>}
                          {a.detail && <span className="block text-ink-2">{a.detail}</span>}
                        </span>
                      </li>
                    ))}
                  </ol>
                </TabsContent>
              </div>
            </Tabs>
          </>
        )}
      </SheetContent>
    </Dialog.Root>
  );
}
