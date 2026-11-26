"use client";
import { ArrowRight, MailCheck } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Simulated } from "@/components/marks";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

export function StartForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<{ inbox: boolean } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/onboard/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setSent(data);
    } catch (err) {
      setError((err as Error).message || "We could not send that. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="vg-rise mt-6 rounded-xl border bg-surface p-5 shadow-card">
        <MailCheck aria-hidden className="size-6" />
        <h2 className="mt-2 font-display text-xl">Check your email</h2>
        <p className="text-ink-2">We sent a secure link to {email}. It expires in 24 hours.</p>
        {sent.inbox && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button asChild><Link href={`/inbox?to=${encodeURIComponent(email.trim().toLowerCase())}`}>Open the demo inbox <ArrowRight /></Link></Button>
            <Simulated label="No email provider set" />
          </div>
        )}
      </div>
    );
  }
  return (
    <form onSubmit={submit} noValidate className="mt-6">
      <Field id="email" label="Work email" error={error}>
        <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error} aria-describedby="email-msg" required />
      </Field>
      <Button type="submit" disabled={busy} className="mt-1">Email me a link <ArrowRight /></Button>
    </form>
  );
}
