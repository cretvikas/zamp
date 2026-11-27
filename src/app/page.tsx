import { ArrowRight, Check, Eye, Flag, Mail } from "lucide-react";
import Link from "next/link";
import { Wordmark } from "@/components/marks";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { STAGES } from "@/lib/stages";

const OUTCOMES = [
  { icon: Check, title: "Clean submissions clear on their own", body: "Every rule passes, the risk read is quiet, and an approval notice goes out. Nobody has to look." },
  { icon: Mail, title: "Fixable mistakes are emailed in seconds", body: "The vendor gets the exact reason and a link that opens only what failed, while the documents are still on their desk." },
  { icon: Flag, title: "Suspicion goes to a person, quietly", body: "If a submission passes every rule and still reads wrong, the model can hold it. The reasons reach the admin and never the vendor." },
  { icon: Eye, title: "Every step stays on the record", body: "The live run, the audit trail and the dashboard all read one event log, including the emails deliberately not sent." },
];

export default function Home() {
  return (
    <div className="min-h-screen">
      <header className="mx-auto flex h-16 max-w-[1120px] items-center justify-between px-4 md:px-8">
        <Wordmark />
        <nav aria-label="Main" className="flex items-center gap-2">
          <Button asChild variant="ghost" size="sm"><Link href="/inbox">Demo inbox</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href="/admin">Admin console</Link></Button>
          <ThemeToggle />
        </nav>
      </header>

      <main id="main">
        <section className="mx-auto grid max-w-[1120px] gap-12 px-4 pt-12 pb-16 md:px-8 md:pt-20 lg:grid-cols-[minmax(0,1fr)_420px]">
          <div>
            <h1 className="font-display text-[44px] leading-[1.05] sm:text-[64px]">
              Vendor Onboarding<br />Made Easy.
            </h1>
            <p className="mt-6 max-w-lg text-[17px] leading-relaxed text-ink-2">
              VendorGate checks a vendor&apos;s form and documents against identity, tax and bank rules, then returns Approved, Pending or Rejected with every step visible.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild size="lg"><Link href="/onboard">Onboard as a vendor <ArrowRight /></Link></Button>
              <Button asChild size="lg" variant="outline"><Link href="/admin">Open the admin console</Link></Button>
            </div>
          </div>

          <ol aria-label="The pipeline stages" className="relative self-start rounded-xl border bg-surface p-6 shadow-card">
            {STAGES.map((s, i) => (
              <li key={s.id} className="relative grid grid-cols-[24px_minmax(0,1fr)] gap-3 pb-3 last:pb-0">
                {i < STAGES.length - 1 && <span aria-hidden className="absolute top-6 bottom-0 left-[11px] w-0.5 bg-line" />}
                <span aria-hidden className="tnum z-10 flex size-6 items-center justify-center rounded-full border border-line-strong bg-surface font-mono text-[11px] text-ink-2">{s.n}</span>
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    {s.title}
                    {s.engine === "model" && <span className="rounded border border-line-strong px-1 text-[11px] font-normal text-ink-2">model</span>}
                  </span>
                  <span className="block truncate text-[13px] text-ink-3">{s.blurb}</span>
                </span>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t bg-surface">
          <div className="mx-auto grid max-w-[1120px] gap-x-12 gap-y-8 px-4 py-16 sm:grid-cols-2 md:px-8">
            {OUTCOMES.map((o) => (
              <div key={o.title} className="flex gap-4">
                <o.icon aria-hidden className="mt-1 size-5 shrink-0" />
                <div>
                  <h2 className="font-display text-xl">{o.title}</h2>
                  <p className="mt-1 text-ink-2">{o.body}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section aria-labelledby="try-h" className="border-b bg-surface">
          <div className="mx-auto max-w-[1120px] px-4 py-16 md:px-8">
            <h2 id="try-h" className="font-display text-[28px]">Try it yourself</h2>
            <p className="mt-2 max-w-2xl text-ink-2">This is a working demo, and every document is synthetic. No real vendor data is needed.</p>
            <ol className="mt-6 grid gap-6 md:grid-cols-3">
              {[
                ["No sign-in needed", "Open the form and start. Put an email you can open as the contact email: status updates and corrections go there."],
                ["Pick a test pack", "On the first step, choose a scenario. It fills the form and the documents, so you can go straight to Review."],
                ["Watch what happens", "See the checks run live. Try the blurry PAN pack: the correction email comes to you, and its link opens only what failed."],
              ].map(([title, body], i) => (
                <li key={title} className="grid grid-cols-[24px_minmax(0,1fr)] gap-3">
                  <span aria-hidden className="tnum font-mono text-[13px] text-ink-3">{i + 1}</span>
                  <span>
                    <span className="block font-medium">{title}</span>
                    <span className="block text-ink-2">{body}</span>
                  </span>
                </li>
              ))}
            </ol>
            <Button asChild className="mt-6"><Link href="/onboard">Start as a vendor <ArrowRight /></Link></Button>
          </div>
        </section>

        <section className="mx-auto max-w-[1120px] px-4 py-16 md:px-8">
          <h2 className="font-display text-[28px]">The one-way guardrail</h2>
          <p className="mt-2 max-w-2xl text-ink-2">
            The model extracts fields and can raise a flag. It cannot approve, reject, clear a rule or lower a severity. Its output reaches the decision as one possible review input and nothing else, so caution can only ever be added.
          </p>
        </section>
      </main>
    </div>
  );
}
