import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ADMIN_COOKIE, adminCookieValue, passcode } from "@/lib/server/auth";

export async function POST(req: Request) {
  const { code } = (await req.json()) as { code?: string };
  if (code !== passcode()) return NextResponse.json({ error: "That passcode is not right. Check it and try again." }, { status: 401 });
  (await cookies()).set(ADMIN_COOKIE, adminCookieValue(), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 12 });
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  (await cookies()).delete(ADMIN_COOKIE);
  return NextResponse.json({ ok: true });
}
