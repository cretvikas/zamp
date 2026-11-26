"use client";
import { AlertTriangle, ArrowRight, Check, ChevronDown, Mail, MailX, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { DocPreview } from "@/components/doc-preview";
import { FindingEvidence, OutcomeIcon, outcomeWord, RiskReasons, ScoreBar, type DocRef } from "@/components/evidence";
import { Seal, Simulated, StatusBadge, statusWord } from "@/components/marks";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/overlays";
import { DOC_LABELS, FIELD_LABELS } from "@/lib/engine/config";
import { RULE_TITLES } from "@/lib/engine/rules";
import { foldEvents, type RawEvent, type StageView } from "@/lib/fold";
import type { RunDetail } from "@/lib/server/views";
import type { DocKind, FieldKey, Finding, RiskAssessment, RuleId, StageState } from "@/lib/types";
import { cn, formatDuration } from "@/lib/utils";
import { FlagActions, OverrideActions, RequestCorrection } from "./actions";

function Marker({ state }: { state: StageState }) {
  if (state === "running") {
    return (
      <span className="relative flex size-6 items-center justify-center" aria-hidden>
        <span className="vg-halo absolute size-3 rounded-full bg-accent" />
        <span className="vg-breathe size-3 rounded-full bg-accent" />
      </span>
    );
  }
  const base = "flex size-6 items-center justify-center rounded-full bg-bg";
  if (state === "queued") return <span className={base} aria-hidden><span className="size-2 rounded-full border border-line-strong bg-surface" /></span>;
  if (state === "passed") return <span className={cn(base, "bg-ink text-on-ink")} aria-hidden><Check className="size-3.5" strokeWidth={3} /></span>;
  if (state === "warning") return <span className={cn(base, "bg-accent-soft text-accent")} aria-hidden><AlertTriangle className="size-3.5" strokeWidth={2.5} /></span>;
  return <span className={cn(base, "bg-accent text-white dark:text-[#0d1013]")} aria-hidden><X className="size-3.5" strokeWidth={3} /></span>;
}

const STATE_WORD: Record<StageState, string> = { queued: "Queued", running: "Running", passed: "Passed", warning: "Warning", failed: "Failed" };

function FindingList({ findings }: { findings: Finding[] }) {
  if (!findings.length) return null;
  return (
    <ul className="space-y-2">
      {findings.map((f) => (
        <li key={f.ruleId} className="flex gap-2 text-[13px]">
          <OutcomeIcon outcome={f.outcome} className="mt-0.5" />
          <div className="min-w-0 flex-1">
            <p>
              <span className="font-medium">{f.title}</span>
              {f.carried && <span className="ml-2 text-[11px] text-ink-3">kept from last attempt</span>}
            </p>
            <p className="text-ink-2">{f.internal}</p>
            {["fix", "review", "block"].includes(f.outcome) && <div className="mt-2"><FindingEvidence finding={f} /></div>}
          </div>
        </li>
      ))}
    </ul>
  );
}

interface DocPanel {
  kind: DocKind; documentId: string; filename: string; mime: string; detectedType: string; confidence: number; legible: boolean;
  engine: string; simulated: boolean; carried: boolean; note?: string;
  rows: { label: string; submitted: string | null; extracted: string | null; confidence: number; match: boolean | null }[];
}

function ExtractionPanel({ docs }: { docs: DocPanel[] }) {
  if (!docs?.length) return <p className="text-[13px] text-ink-3">Documents will appear here as they are read.</p>;
  return (
    <div className="space-y-4">
      {[...docs].sort((a, b) => a.kind.localeCompare(b.kind)).map((d) => (
        <section key={d.kind} className="grid grid-cols-[72px_minmax(0,1fr)] gap-3">
          <DocPreview id={d.documentId} mime={d.mime} alt={d.filename} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[13px]">
              <span className="font-medium">{DOC_LABELS[d.kind]}</span>
              <span className="text-ink-3">{d.detectedType.replaceAll("_", " ")}</span>
              <span className="tnum font-mono text-[11px] text-ink-3">{d.confidence.toFixed(2)}</span>
              {d.simulated && <Simulated label="Simulated reader" />}
              {d.carried && <span className="text-[11px] text-ink-3">kept from last attempt</span>}
            </div>
            {d.note && <p className="mt-1 text-[13px] text-accent-ink">{d.note}</p>}
            {!!d.rows.length && (
              <table className="mt-1 w-full table-fixed text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] text-ink-3">
                    <th scope="col" className="w-[30%] py-0.5 font-medium">Field</th>
                    <th scope="col" className="py-0.5 font-medium">Submitted</th>
                    <th scope="col" className="py-0.5 font-medium">Extracted</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.label} className="border-t align-top">
                      <td className="py-0.5 pr-2 text-ink-2">{r.label}</td>
                      <td className="py-0.5 pr-2 break-words">{r.submitted ?? "—"}</td>
                      <td className={cn("py-0.5 break-words", r.match === false && "font-medium text-accent-ink")}>
                        {r.extracted ?? "—"}
                        {r.match === false && <span className="sr-only"> (does not match)</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

interface Msg {
  type: string; state: string; recipient: string; subject?: string; body?: string; ctaLabel?: string; scope?: { fields: FieldKey[]; docs: DocKind[] }; suppressionReason?: string; simulated?: boolean;
}
const MSG_WORD: Record<string, string> = {
  fix: "Correction email", holding: "Neutral holding message", approval: "Approval notice", rejection: "Rejection notice", admin_alert: "Admin alert",
  magic_link: "Onboarding link", link_reminder: "Reminder: link not opened", reminder: "Reminder: form not finished", status_link: "Status link",
};

export function MessageCard({ m, simulated }: { m: Msg; simulated?: boolean }) {
  if (m.state === "suppressed") {
    return (
      <div className="rounded-md border border-accent-line bg-accent-soft p-3 text-[13px]">
        <p className="flex items-center gap-2 font-medium text-accent-ink"><MailX aria-hidden className="size-4" /> {MSG_WORD[m.type] ?? m.type} suppressed</p>
        <p className="mt-1 text-ink">{m.suppressionReason}</p>
        <p className="mt-1 text-ink-2">Not sent to {m.recipient}</p>
      </div>
    );
  }
  return (
    <div className="rounded-md border p-3 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        <Mail aria-hidden className="size-4 text-ink-2" />
        <span className="font-medium">{MSG_WORD[m.type] ?? m.type}</span>
        <span className="text-ink-3">to {m.recipient}</span>
        <span className="ml-auto text-[11px] font-medium text-ink-2 capitalize">{m.state}</span>
        {simulated && m.type !== "admin_alert" && <Simulated label="Demo inbox" />}
      </div>
      {m.subject && <p className="mt-2 font-medium">{m.subject}</p>}
      {m.body && <p className="mt-1 whitespace-pre-line text-ink-2">{m.body}</p>}
      {m.ctaLabel && <p className="mt-2 inline-flex items-center gap-1 text-xs font-medium">{m.ctaLabel} <ArrowRight aria-hidden className="size-3" /></p>}
      {m.scope && (
        <p className="mt-2 text-xs text-ink-3">
          Link opens only: {[...m.scope.docs.map((d) => DOC_LABELS[d]), ...m.scope.fields.map((f) => FIELD_LABELS[f])].join(", ")}
        </p>
      )}
    </div>
  );
}

function StagePanel({ stage, docs, simulated }: { stage: StageView; docs: DocRef[]; simulated: boolean }) {
  const p = (stage.payload ?? {}) as { findings?: Finding[]; docs?: DocPanel[]; risk?: RiskAssessment; messages?: Msg[]; holder?: string };
  if (stage.id === "extraction") return <div className="space-y-4"><ExtractionPanel docs={p.docs ?? []} /><FindingList findings={(p.findings ?? []).filter((f) => f.outcome !== "pass")} /></div>;
  if (stage.id === "risk" && p.risk) {
    return (
      <div className="space-y-3">
        <div className="max-w-sm"><ScoreBar score={p.risk.score} /></div>
        {!!p.risk.categories.length && <p className="text-xs text-ink-2">Categories: {p.risk.categories.map((c) => c.replaceAll("_", " ")).join(", ")}</p>}
        {p.risk.reasons.length ? <RiskReasons reasons={p.risk.reasons} docs={docs} /> : <p className="text-[13px] text-ink-2">Nothing stood out in the documents, the narrative or the contact details.</p>}
        <p className="flex items-center gap-2 font-mono text-[11px] text-ink-3">
          {p.risk.model} · {p.risk.promptVersion}
          {p.risk.simulated && <Simulated label="Simulated heuristic" className="font-sans" />}
        </p>
        {p.risk.note && <p className="text-[13px] text-ink-2">{p.risk.note}</p>}
        {p.risk.error && <p className="text-[13px] text-accent-ink">{p.risk.simulated ? `Model unavailable (${p.risk.error}), so the local heuristic ran instead.` : `Malformed model reply, treated as no flag: ${p.risk.error}`}</p>}
      </div>
    );
  }
  if (stage.id === "communication" && p.messages) return <div className="space-y-2">{p.messages.map((m) => <MessageCard key={m.type + m.state} m={m} simulated={m.simulated ?? simulated} />)}</div>;
  if (stage.id === "bank_check") return <div className="space-y-2"><Simulated label="Simulated bank directory" /><FindingList findings={p.findings ?? []} /></div>;
  if (stage.id === "decision") return <p className="text-[13px] text-ink-2">{stage.summary}</p>;
  if (p.findings?.length) return <FindingList findings={p.findings} />;
  return <p className="text-[13px] text-ink-3">{stage.state === "queued" ? "This stage has not started." : "Working."}</p>;
}

function StageRow({ stage, docs, simulated, last }: { stage: StageView; docs: DocRef[]; simulated: boolean; last: boolean }) {
  const [open, setOpen] = useState(false);
  const live = stage.state === "running";
  const line = live ? stage.waiting : stage.summary ?? stage.blurb;
  const disabled = stage.state === "queued";
  const sim = stage.engine === "mock" || (stage.engine === "model" && simulated);
  return (
    <li className="relative">
      {!last && <span aria-hidden className="absolute top-8 bottom-0 left-[11px] w-0.5 bg-line" />}
      <button
        type="button" disabled={disabled} aria-expanded={open} aria-controls={`panel-${stage.id}`} onClick={() => setOpen(!open)}
        className={cn("group grid h-12 w-full grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-3 rounded-md text-left", !disabled && "hover:bg-surface-2/60")}
      >
        <Marker state={stage.state} />
        <span className="min-w-0">
          <span className="flex items-baseline gap-2">
            <span className={cn("shrink-0 text-sm font-medium", disabled && "text-ink-3")}>{stage.n}. {stage.title}</span>
            {sim && stage.state !== "queued" && <Simulated className="hidden lg:inline-flex" />}
          </span>
          <span className={cn("block truncate text-[13px]", live ? "text-ink" : "text-ink-3", (stage.state === "warning" || stage.state === "failed") && "text-accent-ink")}>{line}</span>
        </span>
        <span className="flex items-center gap-2 pr-1">
          <span className="tnum w-14 text-right font-mono text-xs text-ink-3">{stage.durationMs != null ? formatDuration(stage.durationMs) : ""}</span>
          <span className="sr-only">{STATE_WORD[stage.state]}</span>
          <ChevronDown aria-hidden className={cn("size-4 text-ink-3 transition-transform duration-150", open && "rotate-180", disabled && "opacity-0")} />
        </span>
      </button>
      {open && (
        <div id={`panel-${stage.id}`} className="vg-rise mb-2 ml-9 rounded-lg border bg-surface p-4">
          <StagePanel stage={stage} docs={docs} simulated={simulated} />
        </div>
      )}
    </li>
  );
}

const OWNER_LINE: Record<string, string> = {
  approved: "No further action", pending_vendor: "Owner: the vendor", pending_internal: "Owner: internal review",
  pending_both: "Owner: the vendor and internal review", rejected: "Non-curable. Closed.",
};

function RuleTable({ findings, previous }: { findings: Finding[]; previous: Finding[] }) {
  const ids = Object.keys(RULE_TITLES) as RuleId[];
  return (
    <div>
      <table className="w-full text-[13px]">
        <caption className="sr-only">Rule-by-rule results</caption>
        <tbody>
          {ids.map((id) => {
            const f = findings.find((x) => x.ruleId === id);
            const before = previous.find((x) => x.ruleId === id);
            return (
              <tr key={id} className="border-b align-top last:border-0">
                <td className="py-1.5 pr-2"><OutcomeIcon outcome={f?.outcome ?? "na"} /></td>
                <td className="py-1.5">
                  <span className="font-medium">{RULE_TITLES[id]}</span>
                  <span className="sr-only"> {outcomeWord[f?.outcome ?? "na"]}</span>
                  <span className="block text-ink-3">{f?.internal ?? "Did not run."}</span>
                  {before && before.outcome !== f?.outcome && <span className="block text-[11px] text-ink-3">Attempt before: {outcomeWord[before.outcome]}</span>}
                  {f?.carried && <span className="block text-[11px] text-ink-3">Kept from last attempt</span>}
                </td>
                <td className="py-1.5 pl-2 text-right font-mono text-[11px] text-ink-3">{id}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function DecisionCard({ detail, stages, done }: { detail: RunDetail; stages: StageView[]; done: boolean }) {
  const { sub, status, findings, risk, docs } = detail;
  const decided = done && !["processing", "draft", "abandoned"].includes(status);
  const active = stages.find((s) => s.state === "running");
  const passedCount = stages.filter((s) => !["queued", "running"].includes(s.state)).length;

  if (!decided) {
    return (
      <aside aria-label="Decision" className="rounded-xl border bg-surface p-6 shadow-card lg:h-[calc(100vh-104px)] lg:max-h-[780px]">
        <div className="flex items-center gap-4">
          <span className="size-14 shrink-0 rounded-full border-2 border-dashed border-line-strong" aria-hidden />
          <div>
            <p className="font-display text-2xl">Deciding</p>
            <p className="text-[13px] text-ink-3 tnum">{passedCount} of 8 stages complete</p>
          </div>
        </div>
        <p className="mt-6 text-[13px] text-ink-2">
          {active ? <>Now: <span className="text-ink">{active.waiting ?? active.title}</span></> : "Waiting for the run to start."}
        </p>
        <p className="mt-2 text-[13px] text-ink-3">The decision comes from the rule engine, after the risk read. Nothing is decided yet.</p>
      </aside>
    );
  }

  const issues = findings.filter((f) => ["block", "review", "fix"].includes(f.outcome));
  issues.sort((a, b) => order(a) - order(b));
  const flagged = risk?.flag && risk.verdict === "open";
  const r10 = findings.find((f) => f.ruleId === "R10" && f.outcome === "review" && f.recommendedAction);
  const bankChange = findings.some((f) => f.ruleId === "R14" && f.outcome === "review");
  const notes = findings.filter((f) => f.outcome === "note");
  const docRefs = docs as DocRef[];

  return (
    <aside aria-label="Decision" className="vg-rise flex flex-col rounded-xl border bg-surface p-6 shadow-card lg:h-[calc(100vh-104px)] lg:max-h-[780px]">
      <div className="flex items-start gap-4">
        <Seal status={status} />
        <div className="min-w-0">
          <h2 className="font-display text-[28px] leading-tight">{statusWord(status)}</h2>
          <p className="text-[13px] text-ink-2">{OWNER_LINE[status]}</p>
        </div>
      </div>
      <p className="mt-4 text-sm">{sub.decision?.summary}</p>

      <Tabs defaultValue="why" className="mt-4 flex min-h-0 flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="why">Reasoning</TabsTrigger>
          <TabsTrigger value="rules">All rules</TabsTrigger>
          <TabsTrigger value="docs">Documents</TabsTrigger>
        </TabsList>
        <TabsContent value="why" className="min-h-0 flex-1 space-y-4 overflow-y-auto pt-3 pr-1 data-[state=inactive]:hidden">
          {flagged && risk && (
            <section className="space-y-3 rounded-lg border border-accent-line p-3">
              <h3 className="flex items-center gap-2 text-[13px] font-medium">Risk read <span className="font-normal text-ink-3">admin only</span>{risk.simulated && <Simulated label="Simulated heuristic" />}</h3>
              <ScoreBar score={risk.score} />
              <RiskReasons reasons={risk.reasons} docs={docRefs} />
            </section>
          )}
          {issues.filter((f) => f.ruleId !== "R20").map((f) => (
            <section key={f.ruleId} className="text-[13px]">
              <h3 className="flex items-start gap-2 font-medium"><OutcomeIcon outcome={f.outcome} className="mt-0.5" />{f.title}</h3>
              <p className="mt-0.5 ml-6 text-ink-2">{f.internal}</p>
              {f.vendorMessage && f.outcome === "fix" && <p className="mt-1 ml-6 text-xs text-ink-3">Sent to the vendor</p>}
              <div className="mt-2 ml-6"><FindingEvidence finding={f} /></div>
              {f.recommendedAction && f.ruleId !== "R14" && <p className="mt-2 ml-6 text-ink">Recommended: {f.recommendedAction}</p>}
            </section>
          ))}
          {!issues.length && (
            <div className="space-y-2 text-[13px]">
              <p className="text-ink-2">Every rule passed and the risk read raised no flag.</p>
              {notes.map((n) => (
                <div key={n.ruleId}>
                  <p className="flex items-start gap-2"><OutcomeIcon outcome="note" className="mt-0.5" /><span><span className="font-medium">Note.</span> {n.internal}</span></p>
                  {!!(n.evidence as { names?: { label: string; name: string }[] })?.names && (
                    <ul className="mt-1 ml-6 text-ink-2">
                      {(n.evidence as { names: { label: string; name: string }[] }).names.map((x) => <li key={x.label}>{x.label}: {x.name}</li>)}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}
        </TabsContent>
        <TabsContent value="rules" className="min-h-0 flex-1 overflow-y-auto pt-3 pr-1 data-[state=inactive]:hidden"><RuleTable findings={findings} previous={detail.previousFindings} /></TabsContent>
        <TabsContent value="docs" className="min-h-0 flex-1 overflow-y-auto pt-3 data-[state=inactive]:hidden">
          <div className="grid grid-cols-3 gap-2">
            {docRefs.map((d) => (
              <a key={d.id} href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer" className="block">
                <DocPreview id={d.id} mime={d.mime} alt={d.filename} />
                <span className="mt-1 block truncate text-[11px] text-ink-2">{DOC_LABELS[d.kind]}</span>
              </a>
            ))}
          </div>
        </TabsContent>
      </Tabs>

      {status.startsWith("pending") && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-4">
          {flagged ? <FlagActions id={sub.id} vendor={sub.form.legalName ?? ""} /> : <OverrideActions id={sub.id} vendor={sub.form.legalName ?? ""} bankChange={bankChange} />}
          {r10 && !bankChange && <RequestCorrection id={sub.id} ruleId="R10" label="Request bank letter" />}
        </div>
      )}
    </aside>
  );
}
const order = (f: Finding) => ({ block: 0, review: f.risk === "high" ? 1 : f.risk === "low" ? 3 : 2, fix: 4 }[f.outcome as string] ?? 9);

export function RunView({ detail }: { detail: RunDetail }) {
  const router = useRouter();
  const [events, setEvents] = useState<RawEvent[]>(detail.events);
  const [announcement, setAnnouncement] = useState("");
  const startedDone = useRef(detail.done);

  useEffect(() => setEvents(detail.events), [detail.events]);

  useEffect(() => {
    if (startedDone.current) return;
    const es = new EventSource(`/api/runs/${detail.sub.id}/stream?after=${detail.lastSeq}`);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as RawEvent;
      setEvents((prev) => (prev.some((x) => x.seq === e.seq) ? prev : [...prev, e]));
      if (e.stage === "run" && e.state === "done") {
        es.close();
        router.refresh();
      } else if (e.state !== "running" && e.stage !== "run") {
        setAnnouncement(`${e.stage.replace("_", " ")}: ${STATE_WORD[e.state as StageState] ?? e.state}`);
      }
    };
    es.addEventListener("end", () => es.close());
    return () => es.close();
  }, [detail.sub.id, detail.lastSeq, router]);

  const { stages, done } = useMemo(() => foldEvents(events), [events]);
  const simulated = !!(stages.find((s) => s.id === "risk")?.payload as { simulated?: boolean } | undefined)?.simulated
    || !!detail.risk?.simulated;
  const docs = detail.docs as DocRef[];
  const { sub, attempts } = detail;

  return (
    <div className="mx-auto max-w-[1280px] px-4 py-6 md:px-8">
      <div aria-live="polite" className="sr-only">{announcement}</div>
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
        <section aria-label="Pipeline stages">
          <Link href="/admin" className="text-[13px] text-ink-3 hover:text-ink">Dashboard</Link>
          <header className="mt-1 mb-6 flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="font-display text-[32px] leading-tight">{sub.form.legalName || sub.email}</h1>
              <p className="mt-1 flex flex-wrap items-center gap-2 text-[13px] text-ink-2">
                <span className="tnum font-mono">{sub.ref}</span>
                <span aria-hidden>·</span>
                <span>{sub.form.contactName}</span>
                <span aria-hidden>·</span>
                <span>{sub.email}</span>
              </p>
            </div>
            {attempts.length > 1 && (
              <nav aria-label="Attempts" className="flex items-center gap-2 text-[13px]">
                {attempts.map((a, i) => (
                  <span key={a.id} className="flex items-center gap-2">
                    {i > 0 && <ArrowRight aria-hidden className="size-3 text-ink-3" />}
                    <Link href={`/admin/runs/${a.id}`} aria-current={a.id === sub.id ? "page" : undefined} className={cn("rounded-md", a.id !== sub.id && "opacity-70 hover:opacity-100")}>
                      <StatusBadge status={a.status} />
                    </Link>
                  </span>
                ))}
              </nav>
            )}
          </header>
          {sub.changed && (
            <p className="mb-3 rounded-md bg-surface-2 p-2 text-[13px] text-ink-2">
              Attempt {sub.attempt}. Changed: {[...sub.changed.docs.map((d) => DOC_LABELS[d]), ...sub.changed.fields.map((f) => FIELD_LABELS[f])].join(", ")}. Only the rules that read those were re-run.
            </p>
          )}
          <ol>
            {stages.map((s, i) => <StageRow key={s.id} stage={s} docs={docs} simulated={simulated} last={i === stages.length - 1} />)}
          </ol>
        </section>
        <div className="lg:sticky lg:top-20"><DecisionCard detail={detail} stages={stages} done={done} /></div>
      </div>
    </div>
  );
}
