import { AlertCircle, ChevronDown, Lock } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

const control =
  "w-full rounded-md border border-line-strong bg-surface px-3 text-[15px] text-ink transition-colors duration-100 placeholder:text-ink-3 hover:border-ink-3 focus-visible:border-ink disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-ink-2 aria-[invalid=true]:border-accent";

export function Input({ className, ...props }: React.ComponentProps<"input">) {
  return <input className={cn(control, "h-10", className)} {...props} />;
}
export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return <textarea className={cn(control, "min-h-20 py-2", className)} {...props} />;
}
export function NativeSelect({ className, children, ...props }: React.ComponentProps<"select">) {
  return (
    <div className="relative">
      <select className={cn(control, "h-10 appearance-none pr-9", className)} {...props}>
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute top-3 right-3 size-4 text-ink-3" />
    </div>
  );
}
export function Label({ className, ...props }: React.ComponentProps<"label">) {
  return <label className={cn("text-[13px] font-medium text-ink", className)} {...props} />;
}

export function Field({
  id, label, hint, error, optional, children, className,
}: {
  id: string; label: string; hint?: string; error?: string | null; optional?: boolean; children: React.ReactNode; className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Label htmlFor={id}>
        {label}
        {optional && <span className="ml-1 font-normal text-ink-3">optional</span>}
      </Label>
      {children}
      <div className="min-h-5 text-[13px]" id={`${id}-msg`}>
        {error ? (
          <span className="flex items-start gap-1 text-accent-ink">
            <AlertCircle aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {error}
          </span>
        ) : hint ? (
          <span className="text-ink-3">{hint}</span>
        ) : null}
      </div>
    </div>
  );
}

export function ReadOnlyValue({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <span className="text-[13px] text-ink-3">{label}</span>
      <span className="flex min-w-0 items-center gap-2 text-right text-[13px] text-ink-2">
        <span className="truncate">{value || "—"}</span>
        <Lock aria-label="Read only" className="size-3 shrink-0 text-ink-3" />
      </span>
    </div>
  );
}
