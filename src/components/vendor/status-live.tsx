"use client";
import { ArrowRight, Check, Clock } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Seal } from "@/components/marks";
import { Button } from "@/components/ui/button";
import type { DisplayStatus, VendorStatus } from "@/lib/server/views";
import { cn } from "@/lib/utils";

const SEAL: Record<string, DisplayStatus> = { approved: "approved", action: "pending_vendor", review: "draft", rejected: "rejected" };

export function StatusLive({ initial, token }: { initial: VendorStatus; token: string }) {
  const router = useRouter();
  const [stages, setStages] = useState(initial.stages);
  const [busy, setBusy] = useState(false);
  const live = initial.state === "processing";
  const [announce, setAnnounce] = useState("");

  useEffect(() => setStages(initial.stages), [initial.stages]);

  useEffect(() => {
    if (!live) return;
    const es = new EventSource(`/api/status/${initial.ref}/stream?t=${token}&after=${initial.lastSeq}`);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as { stage: string; state: string };
      if (e.stage === "run") {
        if (e.state === "done") {
          es.close();
          router.refresh();
        }
        return;
      }
      setStages((prev) => prev.map((s) => {
        if (s.id !== e.stage) return s;
        const state = e.state === "running" ? ("running" as const) : ("done" as const);
        if (state === "done") setAnnounce(`${s.title}: done`);
        return { ...s, state };
      }));
    };
    return () => es.close();
  }, [live, initial.ref, initial.lastSeq, token, router]);

  const openCorrection = async () => {
    setBusy(true);
    const res = await fetch(`/api/status/${initial.ref}/correction`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ t: token }) });
    const data = await res.json();
    if (!res.ok) {
      setBusy(false);
      return toast.error(data.error);
    }
    router.push(data.url);
  };

  const current = stages.find((s) => s.state === "running");
  return (
    <div>
      <div aria-live="polite" className="sr-only">{announce}</div>
      <p className="tnum font-mono text-xs text-ink-3">{initial.ref}{initial.attempt > 1 ? ` · attempt ${initial.attempt}` : ""}</p>
      <div className="mt-2 flex items-start gap-4">
        {live ? (
          <span className="flex size-12 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-line-strong"><span className="vg-breathe size-3 rounded-full bg-ink" /></span>
        ) : (
          <Seal status={SEAL[initial.state]} size={48} attention={initial.state === "action"} />
        )}
        <div className="min-w-0">
          <h1 className="font-display text-[32px] leading-tight">{initial.headline}</h1>
          <p className="mt-1 text-ink-2">{live && current ? `${current.title}.` : initial.detail}</p>
        </div>
      </div>

      {initial.state === "action" && (
        <section className="mt-6 rounded-xl border bg-surface p-5 shadow-card" aria-label="What we need from you">
          <ol className="space-y-3">
            {initial.fixes.map((f, i) => (
              <li key={f} className="grid grid-cols-[20px_minmax(0,1fr)] gap-2">
                <span className="tnum font-mono text-[13px] text-ink-3">{i + 1}</span>
                <span>{f}</span>
              </li>
            ))}
          </ol>
          <Button className="mt-4 w-full sm:w-auto" onClick={openCorrection} disabled={busy}>Fix this now <ArrowRight /></Button>
          <p className="mt-2 text-[13px] text-ink-3">We also emailed this to {initial.email}.</p>
        </section>
      )}

      {initial.state === "review" && (
        <p className="mt-6 flex items-center gap-2 rounded-lg bg-surface-2 p-3 text-[13px] text-ink-2">
          <Clock aria-hidden className="size-4 shrink-0" /> We will email {initial.email} when there is news. Keep your reference, {initial.ref}.
        </p>
      )}

      <ol className="mt-8 border-t pt-4" aria-label="Check progress">
        {stages.map((s) => (
          <li key={s.id} className="flex h-8 items-center gap-3 text-[13px]">
            <span className="flex size-4 items-center justify-center" aria-hidden>
              {s.state === "done" ? <Check className="size-4" strokeWidth={2.5} /> : s.state === "running" ? <span className="vg-breathe size-2 rounded-full bg-ink" /> : <span className="size-1.5 rounded-full bg-line-strong" />}
            </span>
            <span className={cn(s.state === "queued" ? "text-ink-3" : "text-ink", s.state === "running" && "font-medium")}>{s.title}</span>
            <span className="sr-only">{s.state === "done" ? "done" : s.state === "running" ? "in progress" : "waiting"}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
