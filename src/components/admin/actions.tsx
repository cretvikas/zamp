"use client";
import { Flag, ShieldCheck, ShieldX, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/field";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/overlays";

export async function adminPost(id: string, action: string, body: object = {}) {
  const res = await fetch(`/api/admin/submissions/${id}/${action}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? "That did not go through. Please try again.");
  return data;
}

function ReasonDialog({
  trigger, title, description, label, placeholder, cta, ctaVariant, onSubmit,
}: {
  trigger: React.ReactNode; title: string; description: string; label: string; placeholder: string; cta: string;
  ctaVariant?: "default" | "accent"; onSubmit: (reason: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const empty = !reason.trim();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={title} description={description}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setTried(true);
            if (empty) return;
            setOpen(false);
            onSubmit(reason.trim());
          }}
        >
          <Label htmlFor="reason">{label}</Label>
          <Textarea
            id="reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }}
            aria-invalid={tried && empty} aria-describedby="reason-msg" className="mt-1"
          />
          <p id="reason-msg" className="mt-1 min-h-5 text-[13px] text-accent-ink">{tried && empty ? "Add a one-line reason. It goes in the audit log." : ""}</p>
          <div className="mt-4 flex justify-end gap-2">
            <DialogClose asChild><Button type="button" variant="ghost">Cancel</Button></DialogClose>
            <Button type="submit" variant={ctaVariant}>{cta}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function useAction(onOptimistic?: () => void, onRollback?: () => void) {
  const router = useRouter();
  const [, start] = useTransition();
  return (id: string, action: string, body: object, success: string) => {
    onOptimistic?.();
    adminPost(id, action, body)
      .then(() => {
        toast.success(success);
        start(() => router.refresh());
      })
      .catch((e: Error) => {
        onRollback?.();
        toast.error(e.message);
      });
  };
}

export function FlagActions({ id, vendor, onOptimistic, onRollback }: { id: string; vendor: string; onOptimistic?: () => void; onRollback?: () => void }) {
  const act = useAction(onOptimistic, onRollback);
  return (
    <div className="flex gap-2">
      <ReasonDialog
        title="Dismiss this flag?" description={`The decision re-runs for ${vendor} without the flag. Every other rule result stands.`}
        label="Why is this safe?" placeholder="Called the director on the listed number. Company is genuine." cta="Dismiss and re-run"
        trigger={<Button size="sm" variant="outline"><ShieldCheck /> Dismiss</Button>}
        onSubmit={(reason) => act(id, "dismiss", { reason }, "Flag dismissed. Decision re-run.")}
      />
      <Button size="sm" onClick={() => act(id, "confirm", {}, "Flag confirmed. The vendor stays on hold.")}>
        <Flag /> Confirm
      </Button>
    </div>
  );
}

export function OverrideActions({ id, vendor, bankChange }: { id: string; vendor: string; bankChange?: boolean }) {
  const act = useAction();
  return (
    <div className="flex gap-2">
      <ReasonDialog
        title="Reject this vendor?" description={`${vendor} is rejected and told it cannot resubmit. The reason stays internal.`}
        label="Written reason" placeholder="Confirmed duplicate of an existing vendor." cta="Reject" ctaVariant="accent"
        trigger={<Button size="sm" variant="outline"><ShieldX /> Reject</Button>}
        onSubmit={(reason) => act(id, "reject", { reason }, "Rejected and logged.")}
      />
      <ReasonDialog
        title="Approve this vendor?" description={bankChange ? "This updates the bank details on file. Only do this after calling the contact on file." : "This overrides the open findings and writes the vendor to the master record."}
        label="Written reason" placeholder={bankChange ? "Called Lakshmi Varma on the number on file. Change confirmed." : "Reviewed the documents. Holder is the same legal entity."} cta="Approve"
        trigger={<Button size="sm" variant="outline"><ShieldCheck /> Approve</Button>}
        onSubmit={(reason) => act(id, "approve", { reason }, "Approved and logged.")}
      />
    </div>
  );
}

export function RequestCorrection({ id, ruleId, label }: { id: string; ruleId: string; label: string }) {
  const act = useAction();
  return (
    <Button size="sm" variant="outline" onClick={() => act(id, "correction", { ruleId }, "Correction link sent to the vendor.")}>
      <Send /> {label}
    </Button>
  );
}

export function ReminderButton({ id, label = "Send reminder" }: { id: string; label?: string }) {
  const act = useAction();
  return (
    <Button size="sm" variant="outline" onClick={() => act(id, "reminder", {}, "Reminder sent.")}>
      <Send /> {label}
    </Button>
  );
}
