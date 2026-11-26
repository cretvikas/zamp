import { latestByRef } from "@/lib/server/repo";
import { sseResponse } from "@/lib/server/sse";
import { verifyStatusToken } from "@/lib/server/tokens";

export const maxDuration = 300;

export const dynamic = "force-dynamic";

/** The vendor stream carries stage names and progress only, never a payload or an outcome. */
export async function GET(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const sub = await latestByRef(ref);
  if (!sub || !verifyStatusToken(ref, sub.email, t)) return new Response("Not allowed", { status: 401 });
  return sseResponse(req, sub.id, (e) => ({
    seq: e.seq, stage: e.stage, at: e.at, payload: null, duration_ms: null,
    state: e.state === "running" || e.state === "started" || e.state === "done" ? e.state : "passed",
  }));
}
