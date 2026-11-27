import { NextResponse } from "next/server";
import { demoTools } from "@/lib/server/comms";
import { renderDoc } from "@/lib/packs/render";
import { scenarioById } from "@/lib/packs/scenarios";
import { documentsFor, getSubmission, putDocument, saveDraft } from "@/lib/server/repo";
import { readDraftToken } from "@/lib/server/tokens";
import type { DocKind } from "@/lib/types";

/** Demo only: fills the draft from a test pack, so the form can be walked without typing. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { token, scenario } = (await req.json()) as { token?: string; scenario?: string };
  const sub = await getSubmission(id);
  const s = scenarioById(scenario ?? "");
  if (!demoTools() || !sub || !s || readDraftToken(token) !== sub.id || sub.status !== "draft") {
    return NextResponse.json({ error: "Sample data is not available here." }, { status: 400 });
  }
  const form = { ...s.form, contactEmail: sub.email || s.form.contactEmail };
  await saveDraft(id, form, 1);
  for (const [kind, spec] of Object.entries(s.docs(new Date()))) {
    const d = await renderDoc(spec);
    await putDocument(id, kind as DocKind, d.filename, d.mime, d.data);
  }
  const docs = await documentsFor(id);
  return NextResponse.json({ form, docs: docs.map((d) => ({ kind: d.kind, filename: d.filename, size: Number(d.size) })) });
}
