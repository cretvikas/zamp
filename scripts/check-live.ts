// Checks the live providers. Costs a few model calls. Sends an email only with --send-email <address>.
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

async function main() {
  const { renderDoc } = await import("../src/lib/packs/render");
  const { scenarioById } = await import("../src/lib/packs/scenarios");
  const { extractDocument } = await import("../src/lib/server/extract");
  const { assessRisk } = await import("../src/lib/server/risk");
  const { hasModel, listGeminiModels, modelName } = await import("../src/lib/server/llm");
  const { deliver, emailIsReal } = await import("../src/lib/server/comms");
  type Kind = "bank_proof" | "tax_doc" | "incorporation";

  let failed = false;
  if (process.argv.includes("--email-only")) {
    console.log("Model: skipped, --email-only");
  } else if (!hasModel()) {
    console.log("Model: skipped, neither GEMINI_API_KEY nor ANTHROPIC_API_KEY is set in .env.local");
  } else {
    console.log(`Model: reading the E5 pack with ${modelName()}`);
    const s = scenarioById("e5")!;
    const now = new Date();
    const docs = await Promise.all(
      Object.entries(s.docs(now)).map(async ([kind, spec]) => ({ ...(await renderDoc(spec)), kind: kind as Kind })),
    );
    const extractions: Partial<Record<Kind, Awaited<ReturnType<typeof extractDocument>>>> = {};
    for (const d of docs) {
      const ex = await extractDocument(d);
      extractions[d.kind] = ex;
      const ok = !ex.simulated;
      failed ||= !ok;
      console.log(`  ${ok ? "ok  " : "FAIL"} ${d.kind}: ${ex.detectedType}, confidence ${ex.confidence}${ex.note ? `, ${ex.note}` : ""}`);
    }
    const risk = await assessRisk({ form: s.form, extractions, findings: [], docs, now });
    failed ||= !!risk.error;
    console.log(`  ${risk.error ? "FAIL" : "ok  "} risk read: score ${risk.score}, flag ${risk.flag}${risk.error ? `, ${risk.error}` : ""}`);
    for (const r of risk.reasons) console.log(`       - ${r.signal}${r.crops ? " [stamp crops attached]" : ""}`);
    if (failed && process.env.GEMINI_API_KEY) {
      const models = await listGeminiModels().catch(() => null);
      console.log(models ? `  Models this key can use: ${models.join(", ")}. Set GEMINI_MODEL in .env.local to change.` : "  The key could not list models, so check that it is valid.");
    }
    if (!risk.flag && !risk.error) console.log("  note: E5 is expected to flag. The call worked, but the prompt or threshold needs a look.");
  }

  const i = process.argv.indexOf("--send-email");
  if (i === -1) {
    console.log("Email: skipped. Add --send-email you@example.com to send one test message.");
  } else if (!emailIsReal()) {
    console.log("Email: skipped, set GMAIL_APP_PASSWORD (or RESEND_API_KEY) in .env.local");
  } else {
    try {
      const out = await deliver(process.argv[i + 1], { subject: "VendorGate test email", body: "If this reached your inbox and not spam, email is working." });
      console.log(`Email: ok, provider id ${out.id}`);
    } catch (e) {
      failed = true;
      console.log(`Email: FAIL, ${(e as Error).message}`);
    }
  }
  process.exit(failed ? 1 : 0);
}
main();
