import { NextResponse } from "next/server";
import { getSubmission, saveDraft, audit } from "@/lib/server/repo";
import { readMagicToken, statusToken } from "@/lib/server/tokens";
import { startRun } from "@/lib/server/pipeline";
import type { VendorForm } from "@/lib/types";

export const maxDuration = 300;

const EXPIRED = "Your link has expired. Request a new one to continue.";

async function authed(id: string, token: string | undefined) {
  const sub = await getSubmission(id);
  if (!sub || !token) return null;
  return readMagicToken(token) === sub.email ? sub : null;
}

/** Per-step autosave. The contact email stays the one the magic link verified. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json()) as { token?: string; form?: VendorForm; step?: number };
  const sub = await authed(id, body.token);
  if (!sub) return NextResponse.json({ error: EXPIRED }, { status: 401 });
  if (sub.status !== "draft") return NextResponse.json({ error: "This submission has already been sent." }, { status: 409 });
  const step = Math.min(5, Math.max(1, body.step ?? sub.step));
  if (step > sub.step) await audit({ submissionId: id, ref: sub.ref, actor: "vendor", action: `Reached step ${step}` });
  await saveDraft(id, { ...sub.form, ...body.form, contactEmail: sub.email }, step);
  return NextResponse.json({ ok: true, savedAt: new Date().toISOString() });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = (await req.json()) as { token?: string; form?: VendorForm };
  const sub = await authed(id, body.token);
  if (!sub) return NextResponse.json({ error: EXPIRED }, { status: 401 });
  if (sub.status !== "draft") return NextResponse.json({ error: "This submission has already been sent." }, { status: 409 });
  await saveDraft(id, { ...sub.form, ...body.form, contactEmail: sub.email }, 5);
  startRun(id);
  return NextResponse.json({ ref: sub.ref, t: statusToken(sub.ref, sub.email) });
}
