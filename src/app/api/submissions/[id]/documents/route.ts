import { NextResponse } from "next/server";
import { getSubmission, putDocument } from "@/lib/server/repo";
import { readMagicToken } from "@/lib/server/tokens";
import { run } from "@/lib/server/db";
import { MAX_UPLOAD, UPLOAD_TYPES, validDocKind } from "@/lib/server/uploads";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const form = await req.formData();
  const sub = await getSubmission(id);
  if (!sub || readMagicToken(String(form.get("token"))) !== sub.email || sub.status !== "draft") {
    return NextResponse.json({ error: "Your link has expired. Request a new one to continue." }, { status: 401 });
  }
  const file = form.get("file");
  const kind = String(form.get("kind"));
  if (!(file instanceof File) || !validDocKind(kind)) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  if (!UPLOAD_TYPES.includes(file.type)) return NextResponse.json({ error: "Upload a PDF, JPG or PNG." }, { status: 400 });
  if (file.size > MAX_UPLOAD) return NextResponse.json({ error: "That file is over 4 MB. Try a smaller scan." }, { status: 400 });
  const docId = await putDocument(id, kind, file.name, file.type, new Uint8Array(await file.arrayBuffer()));
  return NextResponse.json({ id: docId, filename: file.name, size: file.size });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { token, kind } = (await req.json()) as { token?: string; kind?: string };
  const sub = await getSubmission(id);
  if (!sub || readMagicToken(token ?? "") !== sub.email || sub.status !== "draft") return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  await run(`DELETE FROM documents WHERE submission_id = ? AND kind = ?`, [id, kind ?? ""]);
  return NextResponse.json({ ok: true });
}
