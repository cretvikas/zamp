import { NextResponse } from "next/server";
import { resendLink } from "@/lib/server/admin";

export async function POST(_: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const out = await resendLink(token);
  if (!out.ok) return NextResponse.json({ error: out.message }, { status: 400 });
  const [name, domain] = out.email.split("@");
  return NextResponse.json({ email: `${name.slice(0, 2)}***@${domain}`, nothingToFix: out.nothingToFix });
}
