import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { runDetail } from "@/lib/server/views";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const { id } = await params;
  const d = await runDetail(id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: "Not found" }, { status: 404 });
}
