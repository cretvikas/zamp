import { renderDoc } from "@/lib/packs/render";
import { scenarioById } from "@/lib/packs/scenarios";
import { demoTools } from "@/lib/server/comms";
import type { DocKind } from "@/lib/types";

/** Demo only: serves a corrected test-pack file. Off as soon as a real email provider is configured. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  const spec = scenarioById(id)?.corrected?.[kind as DocKind];
  if (!demoTools() || !spec) return new Response("Not found", { status: 404 });
  const d = await renderDoc(spec);
  return new Response(Buffer.from(d.data), { headers: { "Content-Type": d.mime } });
}
