import {
  Check, CircleDashed, CircleSlash2, Eye, FlaskConical, GitFork, MailQuestion, PenLine, X, type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { DisplayStatus } from "@/lib/server/views";

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-6", className)}>
      <rect x="3" y="3" width="4" height="18" rx="1" fill="currentColor" />
      <rect x="17" y="3" width="4" height="18" rx="1" fill="currentColor" />
      <path d="M7 8h10M7 13h6" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <Logo className="size-5" />
      <span className="font-display text-[19px] leading-none font-medium">VendorGate</span>
    </span>
  );
}

const STATUS: Record<DisplayStatus, { word: string; short?: string; icon: LucideIcon; tone: "quiet" | "ink" | "attention" }> = {
  approved: { word: "Approved", icon: Check, tone: "ink" },
  pending_vendor: { word: "Pending, vendor", icon: PenLine, tone: "quiet" },
  pending_internal: { word: "Pending, internal", icon: Eye, tone: "attention" },
  pending_both: { word: "Pending, both", icon: GitFork, tone: "attention" },
  rejected: { word: "Rejected", icon: X, tone: "attention" },
  abandoned: { word: "Abandoned", icon: CircleSlash2, tone: "quiet" },
  unopened: { word: "Link not opened", icon: MailQuestion, tone: "quiet" },
  draft: { word: "In progress", icon: CircleDashed, tone: "quiet" },
  processing: { word: "Running", icon: CircleDashed, tone: "quiet" },
};

export function StatusBadge({ status, className }: { status: DisplayStatus; className?: string }) {
  const s = STATUS[status];
  const Icon = s.icon;
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-md border px-2 text-xs font-medium whitespace-nowrap",
        s.tone === "attention" && "border-accent-line bg-accent-soft text-accent-ink",
        s.tone === "ink" && "border-line-strong bg-surface text-ink",
        s.tone === "quiet" && "border-line bg-surface-2 text-ink-2",
        className,
      )}
    >
      <Icon aria-hidden className="size-3" strokeWidth={2.5} />
      {s.word}
    </span>
  );
}
export const statusWord = (s: DisplayStatus) => STATUS[s].word;

export function Simulated({ className, label = "Simulated" }: { className?: string; label?: string }) {
  return (
    <span className={cn("inline-flex h-5 items-center gap-1 rounded border border-dashed border-line-strong px-1.5 text-[11px] font-medium text-ink-2", className)}>
      <FlaskConical aria-hidden className="size-3" />
      {label}
    </span>
  );
}

/** The decision seal. Filled ink for a clean outcome, accent only when a person is needed. */
export function Seal({ status, size = 56, attention: force }: { status: DisplayStatus; size?: number; attention?: boolean }) {
  const s = STATUS[status];
  const Icon = s.icon;
  const attention = force ?? s.tone === "attention";
  const solid = status === "approved" || status === "rejected";
  return (
    <span
      aria-hidden
      style={{ width: size, height: size }}
      className={cn(
        "vg-rise inline-flex shrink-0 items-center justify-center rounded-full",
        solid && !attention && "bg-ink text-on-ink",
        solid && attention && "bg-accent text-white dark:text-[#0d1013]",
        !solid && attention && "border-2 border-accent text-accent",
        !solid && !attention && "border-2 border-line-strong text-ink-2",
      )}
    >
      <Icon style={{ width: size * 0.46, height: size * 0.46 }} strokeWidth={2.5} />
    </span>
  );
}
