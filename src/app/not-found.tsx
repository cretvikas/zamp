import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main id="main" className="flex min-h-screen flex-col items-center justify-center px-4 text-center">
      <h1 className="font-display text-[32px]">We could not find that page</h1>
      <p className="mt-1 text-ink-2">The link may be old or mistyped.</p>
      <Button asChild className="mt-4"><Link href="/">Back to VendorGate</Link></Button>
    </main>
  );
}
