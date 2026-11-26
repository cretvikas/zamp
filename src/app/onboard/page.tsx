import { VendorShell } from "@/components/vendor/shell";
import { StartForm } from "./start-form";

export const metadata = { title: "Start onboarding" };

export default function OnboardStart() {
  return (
    <VendorShell>
      <h1 className="font-display text-[36px] leading-tight">Become a vendor</h1>
      <p className="mt-2 text-ink-2">Enter your work email and we will send you a secure link. It takes about ten minutes, and you will need your tax and bank details and three documents.</p>
      <StartForm />
    </VendorShell>
  );
}
