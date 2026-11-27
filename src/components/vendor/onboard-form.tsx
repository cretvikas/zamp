"use client";
import { ArrowLeft, ArrowRight, Check, Loader } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, NativeSelect, Textarea } from "@/components/ui/field";
import {
  COUNTRIES, DOC_LABELS, docHint, FIELD_LABELS, fieldApplies, INDIAN_STATES, REVIEW_GROUPS, requiredDocs, requiredFields, STEPS,
} from "@/lib/engine/config";
import { FIELD_VALIDATORS } from "@/lib/engine/validators";
import { SCENARIOS } from "@/lib/packs/scenarios";
import type { Country, DocKind, FieldKey, VendorForm } from "@/lib/types";
import { cn } from "@/lib/utils";

const fileUrl = (id: string, token: string, kind: DocKind, d: { filename: string; size: number }) =>
  `/api/submissions/${id}/documents/${kind}?token=${encodeURIComponent(token)}&v=${encodeURIComponent(`${d.size}-${d.filename}`)}`;
import { UploadBox } from "./upload";

type Docs = Partial<Record<DocKind, { filename: string; size: number }>>;
const COMPANY: FieldKey[] = ["legalName", "entityType", "address", "state", "signatory", "contactName", "contactEmail"];
const TAX: FieldKey[] = ["pan", "gstin", "ein", "crn", "vat"];
const BANK: FieldKey[] = ["accountHolder", "accountNumber", "ifsc", "bankName", "routing", "sortCode"];
const HINTS: Partial<Record<FieldKey, string>> = {
  pan: "5 letters, 4 digits, 1 letter", gstin: "15 characters, if you are registered", ifsc: "Printed on your cheque", ein: "Format 12-3456789",
  routing: "9 digits, printed on your check", crn: "From Companies House", vat: "GB followed by 9 digits", sortCode: "6 digits",
  legalName: "Exactly as registered", contactEmail: "We send your status and any corrections here", accountHolder: "As printed on your bank document",
};

export function Stepper({ step, max, onPick }: { step: number; max: number; onPick: (n: number) => void }) {
  return (
    <ol className="mb-8 grid grid-cols-5 gap-1" aria-label="Progress">
      {STEPS.map((s, i) => {
        const n = i + 1;
        const done = n < step;
        const current = n === step;
        return (
          <li key={s.id}>
            <button
              type="button" disabled={n > max} onClick={() => onPick(n)} aria-current={current ? "step" : undefined}
              className="group w-full text-left disabled:cursor-default"
            >
              <span className={cn("block h-1 rounded-sm transition-colors duration-150", done || current ? "bg-ink" : "bg-line-strong")} />
              <span className={cn("mt-1 flex items-center gap-1 text-xs", current ? "font-medium text-ink" : "text-ink-3")}>
                {done && <Check aria-hidden className="size-3" />}
                <span className={cn(!current && "hidden sm:inline")}>{s.label}</span>
                <span className="sr-only">{done ? "completed" : ""}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function OnboardForm({
  id, token, refId, initial, initialStep, initialDocs, demo,
}: {
  id: string; token: string; refId: string; initial: VendorForm; initialStep: number; initialDocs: Docs; demo: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<VendorForm>({ country: "IN", ...initial });
  const [step, setStep] = useState(Math.min(initialStep, 5));
  const [max, setMax] = useState(Math.min(initialStep, 5));
  const [docs, setDocs] = useState<Docs>(initialDocs);
  const [touched, setTouched] = useState<Set<FieldKey>>(new Set());
  const [attempted, setAttempted] = useState(false);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [uploading, setUploading] = useState<DocKind | null>(null);
  const [docError, setDocError] = useState<Partial<Record<DocKind, string>>>({});
  const [sampling, setSampling] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  const country = form.country as Country;
  const required = useMemo(() => requiredFields(country), [country]);
  const needDocs = requiredDocs(form);

  const set = (k: FieldKey, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const issue = useCallback((k: FieldKey): string | null => {
    const v = String(form[k] ?? "").trim();
    if (!v) return required.includes(k) ? `Enter your ${FIELD_LABELS[k].toLowerCase()}.` : null;
    return FIELD_VALIDATORS[k]?.(v) ?? null;
  }, [form, required]);
  const shown = (k: FieldKey) => (touched.has(k) || attempted ? issue(k) : null);

  const save = useCallback(async (nextStep: number) => {
    setSaved("saving");
    try {
      const res = await fetch(`/api/submissions/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, form, step: nextStep }) });
      if (!res.ok) throw new Error((await res.json()).error);
      setSaved("saved");
    } catch (e) {
      setSaved("error");
      toast.error((e as Error).message || "We could not save. Check your connection.");
    }
  }, [id, token, form]);

  const stepFields = (n: number): FieldKey[] => (n === 1 ? COMPANY : n === 2 ? TAX : n === 3 ? BANK : []).filter((k) => fieldApplies(k, country));
  const go = (n: number) => {
    setStep(n);
    setMax((m) => Math.max(m, n));
    setAttempted(false);
    requestAnimationFrame(() => heading.current?.focus());
  };
  const next = () => {
    const bad = stepFields(step).filter((k) => issue(k));
    if (step === 4) {
      const missing = needDocs.filter((d) => !docs[d]);
      if (missing.length) {
        setDocError(Object.fromEntries(missing.map((d) => [d, `Upload your ${DOC_LABELS[d].toLowerCase()} to continue.`])));
        return;
      }
    }
    if (bad.length) {
      setAttempted(true);
      document.getElementById(`f-${bad[0]}`)?.focus();
      return;
    }
    save(step + 1);
    go(step + 1);
  };

  const upload = async (kind: DocKind, file: File) => {
    setUploading(kind);
    setDocError((d) => ({ ...d, [kind]: undefined }));
    const body = new FormData();
    body.set("token", token);
    body.set("kind", kind);
    body.set("file", file);
    try {
      const res = await fetch(`/api/submissions/${id}/documents`, { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setDocs((d) => ({ ...d, [kind]: { filename: data.filename, size: data.size } }));
    } catch (e) {
      setDocError((d) => ({ ...d, [kind]: (e as Error).message || "That upload did not finish. Try again." }));
    } finally {
      setUploading(null);
    }
  };
  const remove = async (kind: DocKind) => {
    setDocs((d) => { const n = { ...d }; delete n[kind]; return n; });
    await fetch(`/api/submissions/${id}/documents`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, kind }) });
  };

  const loadSample = async (scenario: string) => {
    if (!scenario || sampling) return;
    setSampling(scenario);
    try {
      const res = await fetch(`/api/submissions/${id}/sample`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, scenario }) });
      const data = await res.json();
      if (!res.ok) return toast.error(data.error);
      setForm(data.form);
      setDocs(Object.fromEntries(data.docs.map((d: { kind: DocKind; filename: string; size: number }) => [d.kind, d])));
      setMax(5);
      toast.success("Sample data filled in. Walk through the steps or jump to Review.");
    } finally {
      setSampling(null);
    }
  };

  const submit = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await fetch(`/api/submissions/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, form }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      router.push(`/status/${data.ref}?t=${data.t}`);
    } catch (e) {
      setSubmitError((e as Error).message || "We could not submit. Check your connection and try again.");
      setSubmitting(false);
    }
  };

  const text = (k: FieldKey, extra: { optional?: boolean; mono?: boolean; className?: string; upper?: boolean } = {}) => {
    const err = shown(k);
    return (
      <Field key={k} id={`f-${k}`} label={k === "state" ? COUNTRIES[country].stateLabel : FIELD_LABELS[k]} hint={HINTS[k]} error={err} optional={extra.optional} className={extra.className}>
        <Input
          id={`f-${k}`} value={String(form[k] ?? "")} aria-invalid={!!err} aria-describedby={`f-${k}-msg`} aria-required={required.includes(k)}
          autoComplete="off" spellCheck={false} className={extra.mono ? "tnum font-mono text-sm" : undefined}
          onChange={(e) => set(k, extra.upper ? e.target.value.toUpperCase() : e.target.value)}
          onBlur={() => setTouched((t) => new Set(t).add(k))}
        />
      </Field>
    );
  };

  const titles = ["Tell us about your company", "Your tax details", "Where should we pay you?", "Upload your documents", "Check everything once"];
  const blurb = [
    "We save as you go, so you can leave and come back.",
    "We check the format here so typos never hold you up.",
    "This has to match your bank document exactly.",
    "Clear scans or PDFs work best. We read these automatically.",
    "After you submit, you will watch the checks run. It usually takes under a minute.",
  ];

  return (
    <>
      <Stepper step={step} max={max} onPick={go} />
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="tnum font-mono text-xs text-ink-3">{refId}</p>
          <h1 ref={heading} tabIndex={-1} className="mt-1 font-display text-[32px] leading-tight outline-none">{titles[step - 1]}</h1>
          <p className="mt-1 text-ink-2">{blurb[step - 1]}</p>
        </div>
        <p aria-live="polite" className="mt-6 flex items-center gap-1 text-xs whitespace-nowrap text-ink-3">
          {saved === "saving" && <>Saving</>}
          {saved === "saved" && <><Check aria-hidden className="size-3" /> Saved</>}
          {saved === "error" && <span className="text-accent-ink">Not saved</span>}
        </p>
      </div>

      {demo && step === 1 && (
        <details className="vg-rise mt-4 rounded-lg border border-dashed border-line-strong p-3" open={!form.legalName}>
          <summary className="cursor-pointer text-[13px] font-medium">
            Demo: fill from a test pack <span className="font-normal text-ink-3">{SCENARIOS.length} cases</span>
          </summary>
          <p className="mt-1 text-[13px] text-ink-2">Each one fills this form and its three documents with a synthetic pack, then you submit it and watch the checks run.</p>
          <ul className="mt-2 -mx-1 max-h-72 overflow-y-auto">
            {SCENARIOS.map((s) => (
              <li key={s.id}>
                <button
                  type="button" onClick={() => loadSample(s.id)} disabled={sampling === s.id}
                  className="grid w-full grid-cols-[64px_minmax(0,1fr)] gap-2 rounded-md px-1 py-2 text-left hover:bg-surface-2 disabled:opacity-60"
                >
                  <span className="pt-0.5 font-mono text-xs text-ink-3">{s.label}</span>
                  <span className="min-w-0">
                    <span className="block text-[13px] font-medium">{s.title}{sampling === s.id && " · filling in"}</span>
                    <span className="block text-[13px] text-ink-2">{s.blurb}</span>
                    <span className="block text-xs text-ink-3">Expected: {s.expected}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <form className="mt-6" onSubmit={(e) => { e.preventDefault(); if (step < 5) next(); else submit(); }} noValidate>
        {step === 1 && (
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            <Field id="f-country" label="Country" className="sm:col-span-2">
              <NativeSelect id="f-country" value={country} onChange={(e) => setForm((f) => ({ ...f, country: e.target.value as Country, entityType: "", state: "" }))}>
                {Object.entries(COUNTRIES).map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
              </NativeSelect>
            </Field>
            {text("legalName", { className: "sm:col-span-2" })}
            {text("tradeName", { optional: true })}
            <Field id="f-entityType" label="Entity type" error={shown("entityType")}>
              <NativeSelect id="f-entityType" value={form.entityType ?? ""} aria-invalid={!!shown("entityType")} aria-describedby="f-entityType-msg" onChange={(e) => set("entityType", e.target.value)} onBlur={() => setTouched((t) => new Set(t).add("entityType"))}>
                <option value="">Choose one</option>
                {COUNTRIES[country].entities.map((x) => <option key={x}>{x}</option>)}
              </NativeSelect>
            </Field>
            <Field id="f-address" label="Registered address" error={shown("address")} className="sm:col-span-2">
              <Textarea id="f-address" value={form.address ?? ""} aria-invalid={!!shown("address")} aria-describedby="f-address-msg" onChange={(e) => set("address", e.target.value)} onBlur={() => setTouched((t) => new Set(t).add("address"))} />
            </Field>
            {country === "IN" ? (
              <Field id="f-state" label="State" error={shown("state")}>
                <NativeSelect id="f-state" value={form.state ?? ""} aria-invalid={!!shown("state")} aria-describedby="f-state-msg" onChange={(e) => set("state", e.target.value)} onBlur={() => setTouched((t) => new Set(t).add("state"))}>
                  <option value="">Choose one</option>
                  {INDIAN_STATES.map((s) => <option key={s}>{s}</option>)}
                </NativeSelect>
              </Field>
            ) : text("state")}
            {text("signatory")}
            {text("contactName")}
            {text("contactEmail")}
          </div>
        )}
        {step === 2 && (
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {stepFields(2).map((k) => text(k, { mono: true, upper: k !== "ein", optional: !required.includes(k) }))}
          </div>
        )}
        {step === 3 && (
          <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
            {text("accountHolder", { className: "sm:col-span-2" })}
            {text("accountNumber", { mono: true })}
            {fieldApplies("ifsc", country) && text("ifsc", { mono: true, upper: true })}
            {fieldApplies("routing", country) && text("routing", { mono: true })}
            {fieldApplies("sortCode", country) && text("sortCode", { mono: true })}
            {fieldApplies("bankName", country) && text("bankName")}
          </div>
        )}
        {step === 4 && (
          <div className="space-y-2">
            {(["bank_proof", "tax_doc", "incorporation"] as DocKind[]).map((k) => (
              <UploadBox
                key={k} id={`doc-${k}`} label={DOC_LABELS[k]} hint={docHint(k, country)} required={needDocs.includes(k)}
                file={docs[k]} busy={uploading === k} error={docError[k]} onFile={(f) => upload(k, f)} onRemove={() => remove(k)}
                href={docs[k] && uploading !== k ? fileUrl(id, token, k, docs[k]!) : undefined}
              />
            ))}
          </div>
        )}
        {step === 5 && (
          <div className="space-y-6">
            {REVIEW_GROUPS.map((g, gi) => (
              <section key={g.title}>
                <div className="flex items-baseline justify-between border-b pb-1">
                  <h2 className="text-[13px] font-medium">{g.title}</h2>
                  <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => go(gi + 1)} aria-label={`Edit ${g.title}`}>Edit</Button>
                </div>
                <dl>
                  {g.fields.filter((k) => fieldApplies(k, country) && form[k]).map((k) => (
                    <div key={k} className="grid grid-cols-[140px_minmax(0,1fr)] gap-2 border-b py-2 text-[13px] last:border-0 sm:grid-cols-[180px_minmax(0,1fr)]">
                      <dt className="text-ink-3">{k === "state" ? COUNTRIES[country].stateLabel : FIELD_LABELS[k]}</dt>
                      <dd className="break-words">{k === "country" ? COUNTRIES[country].label : String(form[k])}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
            <section>
              <div className="flex items-baseline justify-between border-b pb-1">
                <h2 className="text-[13px] font-medium">Documents</h2>
                <Button type="button" variant="link" size="sm" className="h-auto px-0" onClick={() => go(4)} aria-label="Edit Documents">Edit</Button>
              </div>
              <ul>
                {Object.entries(docs).map(([k, d]) => (
                  <li key={k} className="grid grid-cols-[140px_minmax(0,1fr)] gap-2 border-b py-2 text-[13px] last:border-0 sm:grid-cols-[180px_minmax(0,1fr)]">
                    <span className="text-ink-3">{DOC_LABELS[k as DocKind]}</span><a href={fileUrl(id, token, k as DocKind, d!)} target="_blank" rel="noopener noreferrer" className="truncate underline decoration-line-strong underline-offset-4 hover:decoration-ink">
                      {d!.filename}<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
            {submitError && <p role="alert" className="text-[13px] text-accent-ink">{submitError}</p>}
          </div>
        )}

        <div className="mt-6 flex items-center justify-between">
          {step > 1 ? <Button type="button" variant="ghost" onClick={() => go(step - 1)}><ArrowLeft /> Back</Button> : <span />}
          {step < 5 ? (
            <Button type="submit">Continue <ArrowRight /></Button>
          ) : (
            <Button type="submit" size="lg" disabled={submitting}>
              {submitting ? <><Loader aria-hidden className="animate-spin" /> Submitting</> : <>Submit for checks <ArrowRight /></>}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
