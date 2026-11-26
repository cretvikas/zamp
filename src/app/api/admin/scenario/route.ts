import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { draftFromScenario } from "@/lib/server/intake";
import { startRun } from "@/lib/server/pipeline";
import { scenarioById } from "@/lib/packs/scenarios";

export const maxDuration = 300;

export async function POST(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const { id } = (await req.json()) as { id?: string };
  const s = scenarioById(id ?? "");
  if (!s) return NextResponse.json({ error: "Unknown scenario." }, { status: 400 });
  const d = await draftFromScenario(s, new Date());
  startRun(d.id);
  return NextResponse.json({ id: d.id });
}
