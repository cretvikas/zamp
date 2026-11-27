import { NextResponse } from "next/server";
import { getSubmission, saveDraft, audit } from "@/lib/server/repo";
import { emailIssue } from "@/lib/engine/validators";
import { readDraftToken, statusToken } from "@/lib/server/tokens";
import { startRun } from "@/lib/server/pipeline";
import type { VendorForm } from "@/lib/types";

export const maxDuration = 300;

const EXPIRED = "This form link is not valid. Start a new form to continue.";

async function authed(id: string, token: string | undefined) {
  const sub = await getSubmission(id);
  if (!sub || !token) return null;
  return readDraftToken(token) === sub.id ? sub : null;
}

/** Per-step autosave. Whatever contact email the vendor types is where later emails go. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json()) as { token?: string; form?: VendorForm; step?: number };
  const sub = await authed(id, body.token);
  if (!sub) return NextResponse.json({ error: EXPIRED }, { status: 401 });
  if (sub.status !== "draft") return NextResponse.json({ error: "This submission has already been sent." }, { status: 409 });
  const step = Math.min(5, Math.max(1, body.step ?? sub.step));
  if (step > sub.step) await audit({ submissionId: id, ref: sub.ref, actor: "vendor", action: `Reached step ${step}` });
  await saveDraft(id, { ...sub.form, ...body.form }, step);
  return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json()) as { token?: string; form?: VendorForm };
  const sub = await authed(id, body.token);
  if (!sub) return NextResponse.json({ error: EXPIRED }, { status: 401 });
  if (sub.status !== "draft") return NextResponse.json({ error: "This submission has already been sent." }, { status: 409 });
  const form = { ...sub.form, ...body.form };
  const email = (form.contactEmail ?? "").trim().toLowerCase();
  const issue = emailIssue(email);
  if (issue) return NextResponse.json({ error: issue }, { status: 400 });
  await saveDraft(id, { ...form, contactEmail: email }, 5);
  startRun(id);
  return NextResponse.json({ ref: sub.ref, t: statusToken(sub.ref, email) });
}
