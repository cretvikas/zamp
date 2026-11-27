"use client";
import { Loader } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

/** Creates the draft on first visit and moves straight into the form. */
export function StartDraft() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  const start = async () => {
    setError(null);
    try {
      const res = await fetch("/api/onboard/start", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      router.replace(`/onboard/${data.token}`);
    } catch (e) {
      setError((e as Error).message || "We could not start your form. Check your connection and try again.");
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (error) {
    return (
      <div className="mt-6">
        <p role="alert" className="text-accent-ink">{error}</p>
        <Button className="mt-3" onClick={start}>Try again</Button>
      </div>
    );
  }
  return <p className="mt-6 flex items-center gap-2 text-ink-2"><Loader aria-hidden className="size-4 animate-spin" /> Opening your form</p>;
}
