import { NextResponse } from "next/server";
import { hasBankChange } from "@/lib/engine/rules";
import { scopeFrom } from "@/lib/server/comms";
import { findingsFor, latestByRef } from "@/lib/server/repo";
import { issueCorrectionToken, verifyStatusToken } from "@/lib/server/tokens";

export async function POST(req: Request, { params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  const { t } = (await req.json()) as { t?: string };
  const sub = await latestByRef(ref);
  if (!sub || !verifyStatusToken(ref, sub.email, t ?? "") || sub.status !== "pending") return NextResponse.json({ error: "This link is not valid." }, { status: 401 });
  const findings = await findingsFor(sub.id);
  const fixes = findings.filter((f) => f.outcome === "fix");
  if (!fixes.length || hasBankChange(findings)) return NextResponse.json({ error: "There is nothing to correct." }, { status: 400 });
  const token = await issueCorrectionToken(sub.id, sub.email, scopeFrom(fixes));
  return NextResponse.json({ url: `/correct/${token}` });
}
