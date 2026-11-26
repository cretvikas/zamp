import { NextResponse } from "next/server";
import { override, requestCorrection, sendReminder, setFlagVerdict } from "@/lib/server/admin";
import { isAdmin } from "@/lib/server/auth";

export async function POST(req: Request, { params }: { params: Promise<{ id: string; action: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  const { id, action } = await params;
  const body = (await req.json().catch(() => ({}))) as { reason?: string; ruleId?: string };
  try {
    if (action === "confirm") return NextResponse.json(await setFlagVerdict(id, "confirmed", body.reason ?? ""));
    if (action === "dismiss") return NextResponse.json(await setFlagVerdict(id, "dismissed", body.reason ?? ""));
    if (action === "approve" || action === "reject") return NextResponse.json(await override(id, action, body.reason ?? ""));
    if (action === "correction") {
      await requestCorrection(id, body.ruleId ?? "");
      return NextResponse.json({ ok: true });
    }
    if (action === "reminder") {
      await sendReminder(id);
      return NextResponse.json({ ok: true });
    }
    return NextResponse.json({ error: "Unknown action." }, { status: 404 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
