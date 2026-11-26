"use client";
import { Command } from "cmdk";
import { Dialog } from "radix-ui";
import { LogOut, Play, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Simulated, Wordmark } from "@/components/marks";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { DialogContent, Dialog as Modal, Tooltip } from "@/components/ui/overlays";
import { SCENARIOS } from "@/lib/packs/scenarios";
import { cn } from "@/lib/utils";

export { ThemeToggle };

function useRunScenario() {
  const router = useRouter();
  return useCallback(async (id: string) => {
    const res = await fetch("/api/admin/scenario", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
    const data = await res.json();
    if (!res.ok) return toast.error(data.error ?? "That scenario did not start.");
    router.push(`/admin/runs/${data.id}`);
  }, [router]);
}

function ScenarioDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const run = useRunScenario();
  return (
    <Modal open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" title="Run a scenario" description="Submits a synthetic test pack through the real pipeline. These vendors have fictional addresses, so their mail lands in the Demo inbox.">
        <ul className="-mx-2 max-h-[60vh] overflow-y-auto">
          {SCENARIOS.map((s) => (
            <li key={s.id}>
              <button
                type="button" onClick={() => { onOpenChange(false); run(s.id); }}
                className="grid w-full grid-cols-[56px_minmax(0,1fr)] gap-2 rounded-md px-2 py-2 text-left hover:bg-surface-2"
              >
                <span className="pt-0.5 font-mono text-xs text-ink-3">{s.label}</span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium">{s.title}</span>
                  <span className="block text-[13px] text-ink-2">{s.blurb}</span>
                  <span className="block text-xs text-ink-3">Expected: {s.expected}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Modal>
  );
}

function Palette({ open, onOpenChange, vendors, onScenario }: { open: boolean; onOpenChange: (o: boolean) => void; vendors: { id: string; name: string; ref: string }[]; onScenario: (id: string) => void }) {
  const router = useRouter();
  const go = (href: string) => { onOpenChange(false); router.push(href); };
  const item = "flex cursor-pointer items-center justify-between gap-2 rounded-md px-3 py-2 text-[13px] data-[selected=true]:bg-surface-2";
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="vg-overlay fixed inset-0 z-40 bg-black/40" />
        <Dialog.Content className="vg-rise fixed top-[16vh] left-1/2 z-50 w-[calc(100vw-32px)] max-w-lg -translate-x-1/2 overflow-hidden rounded-xl border bg-surface shadow-float">
          <Dialog.Title className="sr-only">Jump to</Dialog.Title>
          <Dialog.Description className="sr-only">Search vendors, pages and scenarios</Dialog.Description>
          <Command>
            <div className="flex items-center gap-2 border-b px-3">
              <Search aria-hidden className="size-4 text-ink-3" />
              <Command.Input placeholder="Jump to a vendor, page or scenario" className="h-12 w-full bg-transparent text-sm outline-none placeholder:text-ink-3" />
            </div>
            <Command.List className="max-h-80 overflow-y-auto p-2">
              <Command.Empty className="p-4 text-center text-[13px] text-ink-3">Nothing matches that.</Command.Empty>
              <Command.Group heading="Go to" className="text-xs text-ink-3">
                <Command.Item className={item} onSelect={() => go("/admin")}>Dashboard</Command.Item>
                <Command.Item className={item} onSelect={() => go("/admin/vendors")}>Vendor master</Command.Item>
                <Command.Item className={item} onSelect={() => go("/inbox")}>Demo inbox</Command.Item>
              </Command.Group>
              <Command.Group heading="Vendors" className="mt-2 text-xs text-ink-3">
                {vendors.map((v) => (
                  <Command.Item key={v.id} value={`${v.name} ${v.ref}`} className={item} onSelect={() => go(`/admin/runs/${v.id}`)}>
                    <span className="truncate text-ink">{v.name}</span><span className="font-mono text-xs">{v.ref}</span>
                  </Command.Item>
                ))}
              </Command.Group>
              <Command.Group heading="Run a scenario" className="mt-2 text-xs text-ink-3">
                {SCENARIOS.map((s) => (
                  <Command.Item key={s.id} value={`run ${s.title} ${s.label} ${s.blurb}`} className={item} onSelect={() => { onOpenChange(false); onScenario(s.id); }}>
                    <span className="truncate text-ink">{s.title}</span><span className="font-mono text-xs">{s.label}</span>
                  </Command.Item>
                ))}
              </Command.Group>
            </Command.List>
          </Command>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AdminHeader({ vendors, simulated, open = false }: { vendors: { id: string; name: string; ref: string }[]; simulated: { model: boolean; email: boolean }; open?: boolean }) {
  const path = usePathname();
  const router = useRouter();
  const [palette, setPalette] = useState(false);
  const [scenarios, setScenarios] = useState(false);
  const run = useRunScenario();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const nav = [
    { href: "/admin", label: "Dashboard" },
    { href: "/admin/vendors", label: "Vendor master" },
    { href: "/inbox", label: "Demo inbox" },
  ];
  const signOut = async () => {
    await fetch("/api/admin/login", { method: "DELETE" });
    router.push("/admin/login");
    router.refresh();
  };
  return (
    <header className="sticky top-0 z-30 border-b bg-surface/90 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-[1280px] items-center gap-6 px-4 md:px-8">
        <Link href="/admin" aria-label="VendorGate dashboard"><Wordmark /></Link>
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} aria-current={path === n.href ? "page" : undefined}
              className={cn("rounded-md px-2 py-1 text-[13px] font-medium text-ink-3 transition-colors duration-100 hover:text-ink", path === n.href && "text-ink")}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {(simulated.model || simulated.email) && (
            <Tooltip label={`Local stand-ins are running for: ${[simulated.model && "extraction and risk read", simulated.email && "email delivery"].filter(Boolean).join(", ")}. Add keys in .env.local to go live.`}>
              <span tabIndex={0} className="hidden rounded lg:inline-flex"><Simulated label="Simulated providers" /></span>
            </Tooltip>
          )}
          <Button variant="outline" size="sm" onClick={() => setPalette(true)} className="hidden gap-2 text-ink-3 md:inline-flex">
            <Search /> Jump to <kbd className="font-mono text-[11px]">Ctrl K</kbd>
          </Button>
          <Button size="sm" onClick={() => setScenarios(true)}><Play /> Run scenario</Button>
          <ThemeToggle />
          {!open && (
            <Tooltip label="Sign out">
              <Button variant="ghost" size="icon" onClick={signOut} aria-label="Sign out"><LogOut /></Button>
            </Tooltip>
          )}
        </div>
      </div>
      <ScenarioDialog open={scenarios} onOpenChange={setScenarios} />
      <Palette open={palette} onOpenChange={setPalette} vendors={vendors} onScenario={run} />
    </header>
  );
}
