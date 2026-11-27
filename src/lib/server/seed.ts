import { renderDoc } from "../packs/render";
import { ABANDONED, HISTORY, historyScenario, MASTER, scenarioById } from "../packs/scenarios";
import type { DocKind } from "../types";
import { newId, one, run } from "./db";
import { draftFromScenario, resubmit } from "./intake";
import { runPipeline } from "./pipeline";
import { audit, createDraft, findingsFor } from "./repo";
import { issueCorrectionToken } from "./tokens";
import { scopeFrom } from "./comms";

const hoursAgo = (h: number, now: Date) => new Date(now.getTime() - h * 3_600_000);

/** Real submissions through the real pipeline, backdated, so the dashboard is never a blank screen. */
export async function seed(now = new Date()) {
  for (const v of MASTER) {
    await run(
      `INSERT INTO vendors (id, legal_name, country, tax_id, account_number, bank_code, bank_name, contact_name, contact_email, contact_phone, approved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [newId("ven"), v.legalName, v.country, v.taxId, v.accountNumber, v.bankCode, v.bankName, v.contactName, v.contactEmail, v.contactPhone, hoursAgo(24 * 90, now).toISOString()],
    );
  }

  let h = 24 * 12;
  for (const hist of HISTORY) {
    const at = hoursAgo(h, now);
    const d = await draftFromScenario(historyScenario(hist), at);
    await runPipeline(d.id, { paceMs: 0, offline: true, clock: at, blocklist: false });
    h -= 31;
  }

  const order: [string, number][] = [
    ["us", 150], ["uk", 126], ["sanctions", 102], ["e1a", 78], ["us-w8", 66], ["blurry", 49], ["e2", 30], ["dupe", 19], ["e1b", 9], ["e3", 4], ["injection", 2.2], ["e5", 0.8], ["happy", 0.4],
  ];
  for (const [id, hrs] of order) {
    const at = hoursAgo(hrs, now);
    const scenario = scenarioById(id)!;
    const d = await draftFromScenario(scenario, at);
    await runPipeline(d.id, { paceMs: 0, offline: true, clock: at, blocklist: false });
  }

  // E4 end to end: pending, corrected through the link, approved.
  const e4 = scenarioById("e4")!;
  const at = hoursAgo(26, now);
  const d = await draftFromScenario(e4, at);
  await runPipeline(d.id, { paceMs: 0, offline: true, clock: at, blocklist: false });
  // The personal account goes to a human, who asks for a bank letter in the registered name.
  const holder = (await findingsFor(d.id)).find((f) => f.ruleId === "C06")!;
  const token = await issueCorrectionToken(d.id, d.email, scopeFrom([{ ...holder, outcome: "fix" }]), at);
  const later = new Date(at.getTime() + 18 * 60_000);
  const doc = await renderDoc(e4.corrected!.bank_proof!);
  const next = await resubmit(token, {}, [{ kind: "bank_proof" as DocKind, ...doc }], later);
  await runPipeline(next.id, { paceMs: 0, offline: true, clock: later, blocklist: false });

  for (const a of ABANDONED) {
    const when = hoursAgo(a.hoursAgo, now).toISOString();
    const draft = await createDraft(a.email, when);
    await run(`UPDATE submissions SET form = ?, step = ?, updated_at = ?, opened_at = ? WHERE id = ?`,
      [JSON.stringify(a.form), a.step, when, a.opened === false ? null : when, draft.id]);
    if (a.opened !== false) await audit({ submissionId: draft.id, ref: draft.ref, actor: "vendor", action: `Reached step ${a.step}`, at: when });
  }
}

export async function seedIfEmpty() {
  const n = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM vendors`);
  if (Number(n?.n ?? 0) === 0) await seed();
}
