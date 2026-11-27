"use client";
import { AlertTriangle, ArrowRight, Check, Minus, Phone, X } from "lucide-react";
import { DocPreview } from "@/components/doc-preview";
import { Simulated } from "@/components/marks";
import { DOC_LABELS } from "@/lib/engine/config";
import { isBankChange } from "@/lib/engine/rules";
import type { DocKind, Finding, RiskReason } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface DocRef { id: string; kind: DocKind; mime: string; filename: string }

export function OutcomeIcon({ outcome, className }: { outcome: Finding["outcome"]; className?: string }) {
  const c = cn("size-4 shrink-0", className);
  if (outcome === "fix" || outcome === "block") return <X aria-hidden className={cn(c, "text-accent")} strokeWidth={2.5} />;
  if (outcome === "review") return <AlertTriangle aria-hidden className={cn(c, "text-accent")} />;
  if (outcome === "na") return <Minus aria-hidden className={cn(c, "text-ink-3")} />;
  return <Check aria-hidden className={cn(c, "text-ink-2")} strokeWidth={2.5} />;
}
export const outcomeWord: Record<Finding["outcome"], string> = {
  pass: "Pass", note: "Pass, note", fix: "Fail", review: "Warn", block: "Fail", na: "Not applicable",
};

/** The score against the 0.60 line. A shape as well as a colour. */
export function ScoreBar({ score, threshold = 0.6 }: { score: number; threshold?: number }) {
  const over = score >= threshold;
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <span className="text-[13px] text-ink-2">Risk score</span>
        <span className={cn("tnum font-mono text-[15px] font-medium", over && "text-accent-ink")}>{score.toFixed(2)}</span>
      </div>
      <div className="relative mt-1 h-2 rounded-sm bg-surface-2" role="img" aria-label={`Score ${score.toFixed(2)} against a threshold of ${threshold.toFixed(2)}`}>
        <div className={cn("h-full rounded-sm", over ? "bg-accent" : "bg-ink-3")} style={{ width: `${Math.max(2, score * 100)}%` }} />
        <div className="absolute -top-1 h-4 w-0.5 bg-ink" style={{ left: `${threshold * 100}%` }} />
      </div>
      <p className="tnum mt-1 text-[11px] text-ink-3">Threshold {threshold.toFixed(2)}</p>
    </div>
  );
}

export function RiskReasons({ reasons, docs }: { reasons: RiskReason[]; docs: DocRef[] }) {
  return (
    <ul className="space-y-3">
      {reasons.map((r) => (
        <li key={r.signal} className="text-[13px]">
          <p className="text-ink">{r.signal}</p>
          <p className="mt-0.5 font-mono text-[11px] text-ink-3">
            {r.evidence_ref} · confidence {r.confidence.toFixed(2)}
          </p>
          {!!r.crops?.length && (
            <div className="mt-2 grid max-w-[240px] grid-cols-2 gap-2">
              {r.crops.map((c) => {
                const d = docs.find((x) => x.kind === c.doc);
                if (!d) return null;
                return (
                  <figure key={c.doc}>
                    <DocPreview id={d.id} mime={d.mime} crop={c} alt={`Stamp crop from ${DOC_LABELS[c.doc]}`} />
                    <figcaption className="mt-1 text-[11px] text-ink-3">{DOC_LABELS[c.doc]}</figcaption>
                  </figure>
                );
              })}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function CompareRows({ rows }: { rows: { label: string; submitted?: string | null; extracted?: string | null; source?: string }[] }) {
  return (
    <table className="w-full table-fixed text-[13px]">
      <thead>
        <tr className="text-left text-[11px] text-ink-3">
          <th scope="col" className="w-[28%] pb-1 font-medium">Field</th>
          <th scope="col" className="pb-1 font-medium">Submitted</th>
          <th scope="col" className="pb-1 font-medium">{rows[0]?.source ?? "Found"}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const differs = r.submitted && r.extracted && r.submitted.toLowerCase() !== r.extracted.toLowerCase();
          return (
            <tr key={r.label} className="border-t align-top">
              <td className="py-1 pr-2 text-ink-2">{r.label}</td>
              <td className="py-1 pr-2 break-words">{r.submitted ?? "—"}</td>
              <td className={cn("py-1 break-words", differs && "font-medium text-accent-ink")}>{r.extracted ?? "—"}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function NamesSideBySide({ form, names }: { form: string; names: { label: string; name: string; score: number; band: string }[] }) {
  return (
    <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(0,1fr))]" style={{ gridTemplateColumns: `repeat(${names.length + 1}, minmax(0, 1fr))` }}>
      <div className="rounded-md border p-2">
        <p className="text-[11px] text-ink-3">Form</p>
        <p className="mt-0.5 text-[13px] font-medium">{form}</p>
      </div>
      {names.map((n) => (
        <div key={n.label} className={cn("rounded-md border p-2", n.band !== "match" && "border-accent-line bg-accent-soft")}>
          <p className="text-[11px] text-ink-3">{n.label}</p>
          <p className="mt-0.5 text-[13px] font-medium">{n.name}</p>
          <p className="tnum mt-1 font-mono text-[11px] text-ink-2">{n.score.toFixed(2)} {n.band === "match" ? "match" : n.band === "grey" ? "grey zone" : "mismatch"}</p>
        </div>
      ))}
    </div>
  );
}

function BankChange({ e }: { e: { contactName: string; contactPhone: string; rows: { label: string; old: string; next: string }[] } }) {
  return (
    <div>
      <table className="w-full table-fixed text-[13px]">
        <thead>
          <tr className="text-left text-[11px] text-ink-3">
            <th scope="col" className="w-[24%] pb-1 font-medium">Field</th>
            <th scope="col" className="pb-1 font-medium">On file</th>
            <th scope="col" className="w-5 pb-1"><span className="sr-only">changes to</span></th>
            <th scope="col" className="pb-1 font-medium">This submission</th>
          </tr>
        </thead>
        <tbody>
          {e.rows.map((r) => (
            <tr key={r.label} className="border-t">
              <td className="py-1 pr-2 text-ink-2">{r.label}</td>
              <td className="tnum py-1 pr-2 font-mono text-xs break-words">{r.old}</td>
              <td className="py-1"><ArrowRight aria-hidden className="size-3 text-ink-3" /></td>
              <td className="tnum py-1 font-mono text-xs font-medium break-words text-accent-ink">{r.next}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 flex items-center gap-2 rounded-md bg-surface-2 p-2 text-[13px]">
        <Phone aria-hidden className="size-4 shrink-0" />
        <span>Verify by calling <strong className="font-semibold">{e.contactName}</strong> on <span className="tnum font-mono">{e.contactPhone}</span>, the contact already on file.</span>
      </p>
    </div>
  );
}

/** Inline evidence for a finding: the values themselves, not a description of them. */
export function FindingEvidence({ finding }: { finding: Finding }) {
  const e = (finding.evidence ?? {}) as Record<string, never>;
  if (isBankChange(finding) && e.rows) return <BankChange e={e as never} />;
  if (e.names && finding.outcome !== "pass" && finding.outcome !== "note") return <NamesSideBySide form={e.form} names={e.names} />;
  if (e.rows) return <CompareRows rows={e.rows} />;
  if (e.simulated) return <Simulated />;
  return null;
}
