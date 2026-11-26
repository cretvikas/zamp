import { redirect } from "next/navigation";
import { Wordmark } from "@/components/marks";
import { DEMO_PASSCODE, isAdmin, usingDemoPasscode } from "@/lib/server/auth";
import { LoginForm } from "./form";

export const metadata = { title: "Admin sign in" };

export default async function Login() {
  if (await isAdmin()) redirect("/admin");
  return (
    <main id="main" className="flex min-h-screen items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <Wordmark />
        <h1 className="mt-8 font-display text-[32px] leading-tight">Admin console</h1>
        <p className="mt-1 text-ink-2">Enter the procurement passcode to continue.</p>
        <LoginForm hint={usingDemoPasscode() ? DEMO_PASSCODE : undefined} />
      </div>
    </main>
  );
}
