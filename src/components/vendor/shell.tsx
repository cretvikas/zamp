import Link from "next/link";
import { Wordmark } from "@/components/marks";

export function VendorShell({ children, aside }: { children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b bg-surface">
        <div className="mx-auto flex h-14 max-w-[680px] items-center justify-between px-4">
          <Link href="/" aria-label="VendorGate home"><Wordmark /></Link>
          {aside}
        </div>
      </header>
      <main id="main" className="mx-auto max-w-[680px] px-4 py-8 pb-16">{children}</main>
    </div>
  );
}
