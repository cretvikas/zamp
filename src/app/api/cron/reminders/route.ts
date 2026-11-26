import { NextResponse } from "next/server";
import { sendDueReminders } from "@/lib/server/reminders";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

/** Daily backstop from Vercel Cron, which sends CRON_SECRET as a bearer token. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  return NextResponse.json(await sendDueReminders());
}
