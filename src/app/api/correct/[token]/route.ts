import { NextResponse } from "next/server";
import { CorrectionError, resubmit, type Upload } from "@/lib/server/intake";
import { startRun } from "@/lib/server/pipeline";
import { statusToken } from "@/lib/server/tokens";
import { MAX_UPLOAD, UPLOAD_TYPES, validDocKind } from "@/lib/server/uploads";
import type { VendorForm } from "@/lib/types";

export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const form = await req.formData();
  let fields: Partial<VendorForm> = {};
  try {
    fields = JSON.parse(String(form.get("fields") ?? "{}"));
  } catch {}
  const uploads: Upload[] = [];
  for (const [key, value] of form.entries()) {
    if (!key.startsWith("doc:") || !(value instanceof File)) continue;
    const kind = key.slice(4);
    if (!validDocKind(kind)) continue;
    if (!UPLOAD_TYPES.includes(value.type)) return NextResponse.json({ error: "Upload a PDF, JPG or PNG." }, { status: 400 });
    if (value.size > MAX_UPLOAD) return NextResponse.json({ error: "That file is over 4 MB. Try a smaller scan." }, { status: 400 });
    uploads.push({ kind, filename: value.name, mime: value.type, data: new Uint8Array(await value.arrayBuffer()) });
  }
  try {
    const out = await resubmit(token, fields, uploads);
    startRun(out.id);
    return NextResponse.json({ ref: out.ref, t: statusToken(out.ref, out.email) });
  } catch (e) {
    if (e instanceof CorrectionError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
