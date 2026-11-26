"use client";
import { ExternalLink, FileCheck2, Trash2, UploadCloud } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const fmtSize = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function UploadBox({
  id, label, hint, required, file, busy, error, onFile, onRemove, stateLabel = "Uploaded", href,
}: {
  id: string; label: string; hint: string; required?: boolean; file?: { filename: string; size: number } | null; busy?: boolean; error?: string | null; stateLabel?: string;
  /** Opens the file in a new tab. */
  href?: string;
  onFile: (f: File) => void; onRemove?: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between">
        <label htmlFor={id} className="text-[13px] font-medium">
          {label} {!required && <span className="font-normal text-ink-3">optional</span>}
        </label>
      </div>
      {file ? (
        <div className="flex h-16 items-center gap-3 rounded-lg border bg-surface px-4">
          <FileCheck2 aria-hidden className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">
            {href ? (
              <a
                href={href} target="_blank" rel="noopener noreferrer" title={`Open ${file.filename}`}
                className="group/link flex max-w-full items-center gap-1 text-sm font-medium underline decoration-line-strong underline-offset-4 hover:decoration-ink"
              >
                <span className="truncate">{file.filename}</span>
                <ExternalLink aria-hidden className="size-3.5 shrink-0 text-ink-3 group-hover/link:text-ink" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : (
              <span className="block truncate text-sm font-medium">{file.filename}</span>
            )}
            <span className="text-xs text-ink-3">{fmtSize(file.size)} · {busy ? "Saving" : stateLabel}</span>
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => input.current?.click()}>Replace</Button>
          {onRemove && <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${label}`} onClick={onRemove}><Trash2 /></Button>}
        </div>
      ) : (
        <button
          type="button" onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); }}
          className={cn("flex h-16 w-full items-center gap-3 rounded-lg border border-dashed border-line-strong bg-surface px-4 text-left transition-colors duration-100 hover:border-ink-3", over && "border-ink bg-surface-2")}
        >
          <UploadCloud aria-hidden className="size-5 shrink-0 text-ink-3" />
          <span className="min-w-0">
            <span className="block text-sm font-medium">{busy ? "Uploading" : "Choose a file or drop it here"}</span>
            <span className="block truncate text-xs text-ink-3">{hint}. PDF, JPG or PNG, up to 4 MB.</span>
          </span>
        </button>
      )}
      <input
        ref={input} id={id} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-label={label}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); e.target.value = ""; }}
      />
      <p className="mt-1 min-h-5 text-[13px] text-accent-ink" role={error ? "alert" : undefined}>{error}</p>
    </div>
  );
}
