"use client";
import { ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";

export function LoginForm({ hint }: { hint?: string }) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    if (res.ok) {
      router.push("/admin");
      router.refresh();
      return;
    }
    setError((await res.json()).error);
    setBusy(false);
  };
  return (
    <form onSubmit={submit} className="mt-6">
      <Field id="code" label="Passcode" error={error} hint={hint ? `Demo passcode: ${hint}` : undefined}>
        <Input id="code" type="password" autoFocus autoComplete="current-password" value={code} onChange={(e) => setCode(e.target.value)} aria-invalid={!!error} aria-describedby="code-msg" />
      </Field>
      <Button type="submit" disabled={busy} className="mt-1 w-full">Continue <ArrowRight /></Button>
    </form>
  );
}
