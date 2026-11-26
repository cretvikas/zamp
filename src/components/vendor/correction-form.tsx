"use client";
import { ArrowRight, Loader, MailCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, ReadOnlyValue } from "@/components/ui/field";
import { DOC_LABELS, docHint, FIELD_LABELS } from "@/lib/engine/config";
import { FIELD_VALIDATORS } from "@/lib/engine/validators";
import type { Country, DocKind, FieldKey, VendorForm } from "@/lib/types";
import { UploadBox } from "./upload";

export function CorrectionForm({
  token, reasons, fields, docs, form, locked, existingDocs, sample,
}: {
  token: string; reasons: string[]; fields: FieldKey[]; docs: DocKind[]; form: VendorForm;
  locked: { label: string; value: string }[]; existingDocs: { kind: DocKind; filename: string }[];
  /** Demo only: a corrected file from the test pack. */
  sample?: { kind: DocKind; url: string; filename: string };
}) {
  const router = useRouter();
  const [values, setValues] = useState<Partial<VendorForm>>(Object.fromEntries(fields.map((f) => [f, form[f] ?? ""])));
  const [files, setFiles] = useState<Partial<Record<DocKind, File>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  const issue = (k: FieldKey) => {
    const v = String(values[k] ?? "").trim();
    if (!v) return `Enter your ${FIELD_LABELS[k].toLowerCase()}.`;
    return FIELD_VALIDATORS[k]?.(v) ?? null;
  };
  const missingDocs = docs.filter((d) => !files[d]);
  // A file picked here is not uploaded until resubmit, so it opens from the browser's own copy.
  const previews = useMemo(
    () => Object.fromEntries(Object.entries(files).map(([k, f]) => [k, URL.createObjectURL(f as File)])) as Partial<Record<DocKind, string>>,
    [files],
  );
  useEffect(() => () => Object.values(previews).forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (fields.some(issue) || missingDocs.length) return;
    setBusy(true);
    setError(null);
    const body = new FormData();
    body.set("fields", JSON.stringify(values));
    for (const [k, f] of Object.entries(files)) body.set(`doc:${k}`, f as File);
    try {
      const res = await fetch(`/api/correct/${token}`, { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      router.push(`/status/${data.ref}?t=${data.t}`);
    } catch (err) {
      setError((err as Error).message || "We could not resubmit. Check your connection and try again.");
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <section className="rounded-xl border bg-surface p-5 shadow-card" aria-label="What needs fixing">
        <ol className="space-y-3">
          {reasons.map((r, i) => (
            <li key={r} className="grid grid-cols-[20px_minmax(0,1fr)] gap-2">
              <span className="tnum font-mono text-[13px] text-ink-3">{i + 1}</span><span>{r}</span>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-6 space-y-2">
        {fields.map((k) => {
          const err = tried ? issue(k) : null;
          return (
            <Field key={k} id={`c-${k}`} label={FIELD_LABELS[k]} error={err}>
              <Input id={`c-${k}`} value={String(values[k] ?? "")} aria-invalid={!!err} aria-describedby={`c-${k}-msg`} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} />
            </Field>
          );
        })}
        {docs.map((d) => (
          <UploadBox
            key={d} id={`c-doc-${d}`} stateLabel="Ready to resubmit" label={DOC_LABELS[d]} hint={docHint(d, form.country as Country)} required
            file={files[d] ? { filename: files[d]!.name, size: files[d]!.size } : null}
            href={previews[d]}
            error={tried && !files[d] ? `Upload a new ${DOC_LABELS[d].toLowerCase()} to continue.` : null}
            onFile={(f) => setFiles((x) => ({ ...x, [d]: f }))}
          />
        ))}
      </div>

      {sample && !files[sample.kind] && (
        <p className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-line-strong p-3 text-[13px]">
          <span>Demo: no file to hand?</span>
          <Button
            type="button" size="sm" variant="outline"
            onClick={async () => {
              const blob = await (await fetch(sample.url)).blob();
              setFiles((x) => ({ ...x, [sample.kind]: new File([blob], sample.filename, { type: blob.type }) }));
            }}
          >
            Use the corrected sample
          </Button>
        </p>
      )}
      {error && <p role="alert" className="mt-2 text-[13px] text-accent-ink">{error}</p>}
      <Button type="submit" size="lg" disabled={busy} className="mt-4 w-full sm:w-auto">
        {busy ? <><Loader aria-hidden className="animate-spin" /> Resubmitting</> : <>Resubmit <ArrowRight /></>}
      </Button>

      <details className="mt-8 border-t pt-4">
        <summary className="cursor-pointer text-[13px] font-medium">Everything else is saved and locked</summary>
        <div className="mt-2 divide-y">
          {locked.map((l) => <ReadOnlyValue key={l.label} {...l} />)}
          {existingDocs.filter((d) => !docs.includes(d.kind)).map((d) => <ReadOnlyValue key={d.kind} label={DOC_LABELS[d.kind]} value={d.filename} />)}
        </div>
      </details>
    </form>
  );
}

export function ExpiredLink({ token, state }: { token: string; state: "expired" | "spent" }) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ email: string; nothingToFix: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/correct/${token}/resend`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setSent(data);
    } catch (e) {
      setError((e as Error).message || "We could not send that. Try again in a moment.");
      setBusy(false);
    }
  };
  if (sent) {
    return (
      <div className="vg-rise">
        <MailCheck aria-hidden className="size-6" />
        <h1 className="mt-3 font-display text-[32px] leading-tight">Check your email</h1>
        <p className="mt-1 text-ink-2">
          {sent.nothingToFix ? `There is nothing left to correct. We sent a status link to ${sent.email}.` : `We sent a fresh link to ${sent.email}, the address on file.`}
        </p>
      </div>
    );
  }
  return (
    <div>
      <h1 className="font-display text-[32px] leading-tight">{state === "spent" ? "This link has been used" : "This link has expired"}</h1>
      <p className="mt-1 text-ink-2">{state === "spent" ? "Correction links work once, to keep your details safe." : "Correction links last 7 days, to keep your details safe."} We can send a new one to the email on file.</p>
      <Button className="mt-4" onClick={send} disabled={busy}>Send me a new link</Button>
      {error && <p role="alert" className="mt-2 text-[13px] text-accent-ink">{error}</p>}
    </div>
  );
}
