import { one } from "@/lib/server/db";
import { getSubmission } from "@/lib/server/repo";
import { readMagicToken } from "@/lib/server/tokens";
import { validDocKind } from "@/lib/server/uploads";

/** A vendor viewing their own upload. Same proof as the form itself: the magic link for that email. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const { id, kind } = await params;
  const token = new URL(req.url).searchParams.get("token") ?? "";
  const sub = await getSubmission(id);
  if (!sub || !validDocKind(kind) || readMagicToken(token) !== sub.email) return new Response("Not allowed", { status: 401 });
  const d = await one<{ data: ArrayBuffer; mime: string; filename: string }>(
    `SELECT data, mime, filename FROM documents WHERE submission_id = ? AND kind = ?`, [id, kind],
  );
  if (!d) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(d.data), {
    headers: {
      "Content-Type": d.mime,
      "Content-Disposition": `inline; filename="${d.filename.replace(/["\\\r\n]/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
