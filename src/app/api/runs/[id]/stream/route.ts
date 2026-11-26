import { isAdmin } from "@/lib/server/auth";
import { sseResponse } from "@/lib/server/sse";

export const maxDuration = 300;

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return new Response("Not allowed", { status: 401 });
  const { id } = await params;
  return sseResponse(req, id, (e) => e);
}
