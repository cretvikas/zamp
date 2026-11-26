import { one } from "@/lib/server/db";
import { isAdmin } from "@/lib/server/auth";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return new Response("Not allowed", { status: 401 });
  const { id } = await params;
  const d = await one<{ data: ArrayBuffer; mime: string; filename: string }>(`SELECT data, mime, filename FROM documents WHERE id = ?`, [id]);
  if (!d) return new Response("Not found", { status: 404 });
  return new Response(Buffer.from(d.data), {
    headers: { "Content-Type": d.mime, "Cache-Control": "private, max-age=3600", "Content-Disposition": `inline; filename="${d.filename.replace(/"/g, "")}"`, "X-Content-Type-Options": "nosniff" },
  });
}
