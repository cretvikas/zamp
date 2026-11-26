import { CorrectionForm, ExpiredLink } from "@/components/vendor/correction-form";
import { VendorShell } from "@/components/vendor/shell";
import { COUNTRIES, FIELD_LABELS, fieldApplies, REVIEW_GROUPS } from "@/lib/engine/config";
import { SCENARIOS } from "@/lib/packs/scenarios";
import { demoTools } from "@/lib/server/comms";
import { db } from "@/lib/server/db";
import { documentsFor, findingsFor, getSubmission } from "@/lib/server/repo";
import { checkCorrectionToken } from "@/lib/server/tokens";
import type { FieldKey } from "@/lib/types";

export const metadata = { title: "Fix your submission" };
export const dynamic = "force-dynamic";

export default async function CorrectPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  await db();
  const check = await checkCorrectionToken(token);
  if (check.state === "invalid") {
    return (
      <VendorShell>
        <h1 className="font-display text-[32px] leading-tight">We could not open this link</h1>
        <p className="mt-1 text-ink-2">It may be incomplete. Open it again from your email.</p>
      </VendorShell>
    );
  }
  if (check.state !== "valid") return <VendorShell><ExpiredLink token={token} state={check.state} /></VendorShell>;

  const sub = (await getSubmission(check.submissionId))!;
  const findings = await findingsFor(sub.id);
  const docs = await documentsFor(sub.id);
  const inScope = (f: { reopenFields?: FieldKey[]; reopenDocs?: string[] }) =>
    f.reopenFields?.some((x) => check.scope.fields.includes(x)) || f.reopenDocs?.some((x) => check.scope.docs.includes(x as never));
  const reasons = findings.filter((f) => f.vendorMessage && f.outcome !== "block" && inScope(f)).map((f) => f.vendorMessage!);
  const keys = REVIEW_GROUPS.flatMap((g) => g.fields).filter((k) => fieldApplies(k, sub.form.country) && !check.scope.fields.includes(k) && sub.form[k]);
  const locked = keys.map((k) => ({ label: k === "state" ? COUNTRIES[sub.form.country ?? "IN"].stateLabel : FIELD_LABELS[k], value: k === "country" ? COUNTRIES[sub.form.country ?? "IN"].label : String(sub.form[k]) }));

  const pack = !demoTools() ? undefined : SCENARIOS.find((s) => s.corrected && s.form.legalName === sub.form.legalName);
  const sampleKind = pack && check.scope.docs.find((d) => pack.corrected?.[d]);

  return (
    <VendorShell>
      <p className="tnum font-mono text-xs text-ink-3">{sub.ref}</p>
      <h1 className="mt-1 font-display text-[32px] leading-tight">{reasons.length === 1 ? "One thing to fix" : `${reasons.length} things to fix`}</h1>
      <p className="mt-1 mb-6 text-ink-2">Everything else is saved. This page opens only what needs correcting.</p>
      <CorrectionForm
        token={token} reasons={reasons} fields={check.scope.fields} docs={check.scope.docs} form={sub.form} locked={locked}
        existingDocs={docs.map((d) => ({ kind: d.kind, filename: d.filename }))}
        sample={sampleKind ? { kind: sampleKind, url: `/api/demo/sample/${pack!.id}/${sampleKind}`, filename: "bank-letter.pdf" } : undefined}
      />
    </VendorShell>
  );
}
