import { NextResponse } from "next/server";
import { one } from "@/lib/server/db";
import { inBackground, sendDueReminders } from "@/lib/server/reminders";
import { createDraft, getSubmission, markOpened } from "@/lib/server/repo";
import { DRAFT_COOKIE, issueDraftToken, readDraftToken } from "@/lib/server/tokens";

/** Per-IP and overall caps on new drafts, since anyone can now start a form without signing in. */
const PER_IP_PER_HOUR = 20;
const PER_DAY = 1000;
const recent = new Map<string, number[]>();

function ipOf(req: Request) {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}
function overIpLimit(ip: string, now = Date.now()) {
  const hits = (recent.get(ip) ?? []).filter((t) => t > now - 3_600_000);
  hits.push(now);
  recent.set(ip, hits);
  return hits.length > PER_IP_PER_HOUR;
}

/** Starts a draft, or hands back the one this browser already has open. No email or sign-in needed. */
export async function POST(req: Request) {
  const cookie = req.headers.get("cookie")?.match(new RegExp(`(?:^|;\s*)${DRAFT_COOKIE}=([^;]+)`))?.[1];
  const existingId = readDraftToken(cookie ? decodeURIComponent(cookie) : null);
  const existing = existingId ? await getSubmission(existingId) : null;
  if (existing?.status === "draft") return NextResponse.json({ token: issueDraftToken(existing.id), ref: existing.ref });

  if (overIpLimit(ipOf(req))) {
    return NextResponse.json({ error: "Too many new forms from this network. Please try again in an hour." }, { status: 429 });
  }
  const since = new Date(Date.now() - 86_400_000).toISOString();
  const today = Number((await one<{ n: number }>(`SELECT COUNT(*) AS n FROM submissions WHERE attempt = 1 AND created_at > ?`, [since]))?.n ?? 0);
  if (today >= PER_DAY) {
    return NextResponse.json({ error: "We have reached today's limit for new registrations. Please try again tomorrow." }, { status: 429 });
  }

  const draft = await createDraft();
  await markOpened(draft.id, draft.ref);
  const token = issueDraftToken(draft.id);
  const res = NextResponse.json({ token, ref: draft.ref });
  res.cookies.set(DRAFT_COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 24 * 30 });
  inBackground(() => sendDueReminders());
  return res;
}
