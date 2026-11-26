import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sign } from "./tokens";

export const ADMIN_COOKIE = "vg_admin";
export const DEMO_PASSCODE = "gate-2026";
export const passcode = () => {
  if (process.env.ADMIN_PASSCODE) return process.env.ADMIN_PASSCODE;
  if (process.env.VERCEL) throw new Error("ADMIN_PASSCODE must be set on a deployment");
  return DEMO_PASSCODE;
};
export const usingDemoPasscode = () => !process.env.ADMIN_PASSCODE;

export const adminCookieValue = () => sign(`admin:${passcode()}`);

/** Demo switch: with ADMIN_OPEN=true anyone can use the admin console without a passcode. */
export const adminOpen = () => process.env.ADMIN_OPEN === "true";

export async function isAdmin() {
  if (adminOpen()) return true;
  return (await cookies()).get(ADMIN_COOKIE)?.value === adminCookieValue();
}
export async function requireAdmin() {
  if (!(await isAdmin())) redirect("/admin/login");
}
