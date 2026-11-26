"use client";
import { Dialog as D, Tabs as T, Tooltip as Tip } from "radix-ui";
import { X } from "lucide-react";
import * as React from "react";
import { cn } from "@/lib/utils";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({ className, title, description, children }: { className?: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <D.Portal>
      <D.Overlay className="vg-overlay fixed inset-0 z-40 bg-black/40" />
      <D.Content className={cn("vg-rise fixed top-1/2 left-1/2 z-50 w-[calc(100vw-32px)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-xl border bg-surface p-6 shadow-float", className)}>
        <D.Title className="font-display text-xl">{title}</D.Title>
        {description ? <D.Description className="mt-1 text-[13px] text-ink-2">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
        <div className="mt-4">{children}</div>
        <D.Close aria-label="Close" className="absolute top-4 right-4 rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink">
          <X className="size-4" />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}

export function SheetContent({ title, description, children, className }: { title: string; description?: string; children: React.ReactNode; className?: string }) {
  return (
    <D.Portal>
      <D.Overlay className="vg-overlay fixed inset-0 z-40 bg-black/30" />
      <D.Content className={cn("vg-sheet fixed inset-y-0 right-0 z-50 flex w-full max-w-[760px] flex-col border-l bg-surface shadow-float outline-none", className)}>
        <D.Title className="sr-only">{title}</D.Title>
        <D.Description className="sr-only">{description ?? title}</D.Description>
        {children}
        <D.Close aria-label="Close drawer" className="absolute top-4 right-4 rounded p-1 text-ink-3 hover:bg-surface-2 hover:text-ink">
          <X className="size-4" />
        </D.Close>
      </D.Content>
    </D.Portal>
  );
}

export const Tabs = T.Root;
export function TabsList({ className, ...p }: React.ComponentProps<typeof T.List>) {
  return <T.List className={cn("flex gap-4 border-b", className)} {...p} />;
}
export function TabsTrigger({ className, ...p }: React.ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn("-mb-px border-b-2 border-transparent pb-2 text-[13px] font-medium text-ink-3 transition-colors duration-100 hover:text-ink data-[state=active]:border-ink data-[state=active]:text-ink", className)}
      {...p}
    />
  );
}
export const TabsContent = T.Content;

export function Tooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tip.Provider delayDuration={200}>
      <Tip.Root>
        <Tip.Trigger asChild>{children}</Tip.Trigger>
        <Tip.Portal>
          <Tip.Content sideOffset={4} className="z-50 max-w-64 rounded-md bg-ink px-2 py-1 text-xs text-on-ink shadow-float">
            {label}
          </Tip.Content>
        </Tip.Portal>
      </Tip.Root>
    </Tip.Provider>
  );
}
