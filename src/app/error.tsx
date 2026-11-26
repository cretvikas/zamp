"use client";
import { Button } from "@/components/ui/button";

export default function Error({ reset }: { reset: () => void }) {
  return (
    <main id="main" className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <h1 className="font-display text-[32px]">Something went wrong on our side</h1>
      <p className="mt-1 text-ink-2">Nothing you entered has been lost. Try that again.</p>
      <Button className="mt-4" onClick={reset}>Try again</Button>
    </main>
  );
}
