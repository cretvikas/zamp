import { after } from "next/server";
import { decide, riskFinding } from "../engine/decide";
import { requiredDocs } from "../engine/config";
import { nameBand, nameSimilarity } from "../engine/names";
import { affectedRules, correctionRounds, fixInvariantViolation, masterSignals, RULE_TITLES, RULES, runRules, type RuleInput, type Stage } from "../engine/rules";
import { clean } from "../engine/validators";
import type { DocKind, Extraction, Finding, RiskAssessment, RuleId, StageState } from "../types";
import type { StageId } from "../stages";
import { addToBlocklist, findBlock } from "./blocklist";
import { sanctionsScreen } from "./checks";
import { hasModel, modelName } from "./llm";
import { dispatch } from "./comms";
import { all, j, newId, nowIso, run } from "./db";
import { COMPARE, extractDocument, localExtract } from "./extract";
import {
  audit, docBytes, documentsFor, extractionsFor, findingsFor, getSubmission, listMaster, saveFindings, upsertMaster, type Submission,
} from "./repo";
import { assessRisk, localRisk } from "./risk";
import { reviewBrief } from "./review";

export interface RunOptions {
  /** Minimum visible time per stage. */
  paceMs?: number;
  /** Fixed clock for seeding history. Each stage advances it by a plausible duration. */
  clock?: Date;
  /** Use the local reader and heuristic. Seed data must never spend model quota. */
  offline?: boolean;
  /** Write fraud rejections to the blocklist. Off for seeded demo history, which shares one contact email. */
  blocklist?: boolean;
}

export const defaultPace = () => Number(process.env.PIPELINE_PACE_MS ?? 650);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function emit(submissionId: string, stage: StageId | "run", state: StageState | "started" | "done", payload?: unknown, durationMs?: number, at = nowIso()) {
  await run(`INSERT INTO run_events (submission_id, stage, state, payload, at, duration_ms) VALUES (?,?,?,?,?,?)`,
    [submissionId, stage, state, j(payload), at, durationMs ?? null]);
}

function stageState(findings: Finding[]): StageState {
  if (findings.some((f) => f.outcome === "fix" || f.outcome === "block")) return "failed";
  if (findings.some((f) => f.outcome === "review")) return "warning";
  return "passed";
}

function summarise(findings: Finding[], ok: string) {
  const bad = findings.filter((f) => ["fix", "block", "review"].includes(f.outcome));
  if (!bad.length) return ok;
  return bad.length === 1 ? bad[0].internal : `${bad[0].internal} And ${bad.length - 1} more.`;
}

export function compareRows(kind: DocKind, ex: Extraction, form: Record<string, unknown>) {
  return COMPARE[kind].flatMap((c) => {
    const extracted = ex.fields[c.key]?.value ?? null;
    const submitted = c.form ? (form[c.form] as string | undefined) ?? null : null;
    if (!extracted && !submitted) return [];
    let match: boolean | null = null;
    if (extracted && submitted) {
      match = c.name ? nameBand(nameSimilarity(submitted, extracted)) !== "mismatch" : clean(submitted) === clean(extracted);
    }
    return [{ label: c.label, submitted, extracted, confidence: ex.fields[c.key]?.confidence ?? 0, match }];
  });
}

/**
 * Runs the seven stages for one submission. A linked resubmission re-runs only the rules touched by
 * what changed and keeps every other result, marked as carried.
 */
export async function runPipeline(id: string, opts: RunOptions = {}): Promise<void> {
  const sub = (await getSubmission(id))!;
  const pace = opts.paceMs ?? defaultPace();
  let clock = opts.clock ? new Date(opts.clock) : null;
  const now = () => (clock ? new Date(clock) : new Date());
  const iso = () => now().toISOString();

  const previous = sub.previousId ? await getSubmission(sub.previousId) : null;
  const carried = previous ? await findingsFor(previous.id) : [];
  const only: Set<RuleId> | undefined = previous && sub.changed ? affectedRules(sub.changed.fields, sub.changed.docs) : undefined;
  const carriedFor = (stage: Stage): Finding[] => {
    if (!only) return [];
    const ids = RULES.filter((r) => r.stage === stage && !only.has(r.id)).map((r) => r.id);
    return carried.filter((f) => ids.includes(f.ruleId)).map((f) => ({ ...f, carried: true }));
  };

  async function stage(
    name: StageId,
    waiting: string,
    fn: (progress: (p: unknown) => Promise<void>) => Promise<{ state: StageState; summary: string; payload?: Record<string, unknown> }>,
  ) {
    await emit(id, name, "running", { waiting }, undefined, iso());
    const started = Date.now();
    const result = await fn(async (p) => emit(id, name, "running", p, undefined, iso()));
    const real = Date.now() - started;
    if (real < pace) await sleep(pace - real);
    const duration = clock ? 300 + Math.floor(Math.random() * 900) + (name === "extraction" ? 3200 : name === "risk" ? 2400 : 0) : Date.now() - started;
    if (clock) clock = new Date(clock.getTime() + duration);
    await emit(id, name, result.state, { summary: result.summary, ...result.payload }, duration, iso());
    return result;
  }

  const at0 = iso();
  await run(`UPDATE submissions SET status = 'processing', submitted_at = COALESCE(submitted_at, ?), updated_at = ? WHERE id = ?`, [at0, at0, id]);
  await audit({ submissionId: id, ref: sub.ref, actor: "vendor", action: sub.attempt > 1 ? `Resubmitted (attempt ${sub.attempt})` : "Submitted", from: previous?.status ?? "draft", to: "processing", at: at0 });
  await emit(id, "run", "started", { attempt: sub.attempt, partial: !!only }, undefined, at0);

  const docRows = await documentsFor(id, true);
  const docInputs = docRows.map((d) => ({ kind: d.kind, filename: d.filename, mime: d.mime, data: docBytes(d) }));
  const uploaded = docRows.map((d) => d.kind);
  const input: RuleInput = { form: sub.form, docs: {}, uploaded, master: { duplicates: [], bankChange: null }, sanctions: null, blocked: null };
  const findings: Finding[] = [];

  const rulesStage = async (s: Stage, ok: string, extra?: Record<string, unknown>) => {
    const fresh = runRules(input, s, only);
    const kept = carriedFor(s);
    const list = [...fresh, ...kept].sort((a, b) => a.ruleId.localeCompare(b.ruleId));
    await saveFindings(id, list, iso());
    findings.push(...list);
    return {
      state: stageState(list),
      summary: summarise(list, only ? `${fresh.length} re-run, ${kept.length} kept from attempt ${previous!.attempt}. ${ok}` : ok),
      payload: { findings: list, ...extra },
    };
  };

  // 1 Intake
  await stage("intake", "Checking that every required field and document is here", async () => {
    const need = requiredDocs(sub.form);
    return rulesStage("intake", `All fields present, ${uploaded.length} of ${need.length} required documents uploaded.`);
  });

  // 2 Extraction. Unchanged documents keep their earlier reading.
  const engineLabel = hasModel() ? modelName() : "local reader";
  await stage("extraction", `Waiting for ${engineLabel} to read ${docRows.length} ${docRows.length === 1 ? "document" : "documents"}`, async (progress) => {
    const panels: unknown[] = [];
    const earlier = previous ? await extractionsFor(previous.id) : [];
    const results = await Promise.all(docRows.map(async (d, i) => {
      const prior = d.carried_from ? earlier.find((e) => e.kind === d.kind) : null;
      const ex: Extraction = prior ? prior.extraction : await (opts.offline ? localExtract : extractDocument)({ ...docInputs[i] });
      input.docs[d.kind] = ex;
      await run(`INSERT INTO extractions (id, submission_id, document_id, kind, data, carried, created_at) VALUES (?,?,?,?,?,?,?)`,
        [newId("ext"), id, d.id, d.kind, JSON.stringify(ex), prior ? 1 : 0, iso()]);
      const panel = {
        kind: d.kind, documentId: d.id, filename: d.filename, mime: d.mime, detectedType: ex.detectedType, confidence: ex.confidence,
        legible: ex.legible, engine: ex.engine, simulated: ex.simulated, carried: !!prior, note: ex.note, rows: compareRows(d.kind, ex, sub.form as Record<string, unknown>),
      };
      panels.push(panel);
      await progress({ waiting: `Read ${panels.length} of ${docRows.length} documents`, docs: panels });
      return panel;
    }));
    const r = await rulesStage("extraction", `${results.length} ${results.length === 1 ? "document" : "documents"} read above the confidence threshold.`, { docs: results });
    return r;
  });

  // 3 Field validation
  await stage("validation", "Running format and checksum rules", () =>
    rulesStage("validation", "Identifiers pass their format and checksum rules."));

  // 4 Cross-checks and fraud screen. The master, blocklist and sanctions lookups feed the pure checks as plain inputs.
  await stage("cross_checks", "Comparing the form, the documents, the vendor master and the blocklist", async () => {
    input.master = masterSignals(sub.form, await listMaster());
    input.sanctions = sanctionsScreen(sub.form);
    input.blocked = await findBlock(sub.email, sub.form);
    return rulesStage("cross_checks", "Names, accounts and tax IDs agree. Not blocklisted, no duplicates or sanctions matches.");
  });

  // 5 Risk read. Sees what the rules found; its only output is an escalation input.
  let risk: RiskAssessment | null = null;
  await stage("risk", `Waiting for ${hasModel() ? modelName() : "the local risk heuristic"} to read the whole submission`, async () => {
    risk = await (opts.offline ? localRisk : assessRisk)({ form: sub.form, extractions: input.docs, findings, docs: docInputs, now: now() });
    await run(
      `INSERT INTO risk_assessments (id, submission_id, model, prompt_version, score, flag, categories, reasons, verdict, simulated, error, created_at)
       VALUES (?,?,?,?,?,?,?,?,'open',?,?,?)`,
      [newId("rsk"), id, risk.model, risk.promptVersion, risk.score, risk.flag ? 1 : 0, JSON.stringify(risk.categories), JSON.stringify(risk.reasons), risk.simulated ? 1 : 0, risk.error ?? null, iso()],
    );
    const finding = riskFinding(risk);
    await saveFindings(id, [finding], iso());
    findings.push(finding);
    return {
      state: risk.flag ? "warning" : "passed",
      summary: risk.flag ? `Flagged at ${risk.score.toFixed(2)}, above the 0.60 threshold.` : risk.note ? `Scored ${risk.score.toFixed(2)}, not held: one contact signal only.` : `Scored ${risk.score.toFixed(2)}, below the 0.60 threshold.`,
      payload: { risk, findings: [finding], simulated: risk.simulated },
    };
  });

  // 6 Decision
  const rounds = correctionRounds(sub.attempt, findings);
  const c11: Finding = {
    ruleId: "C11", title: RULE_TITLES.C11, outcome: "pass",
    internal: "Every correction carries a plain-language message and names what to reopen.",
  };
  const violation = findings.map(fixInvariantViolation).find(Boolean);
  if (violation) throw new Error(`C11 violated: ${violation}`);
  await saveFindings(id, [rounds, c11], iso());
  findings.push(rounds);
  const decision = decide(findings);
  await stage("decision", "Applying the decision precedence", async () => ({
    state: decision.status === "approved" ? "passed" : decision.status === "rejected" ? "failed" : "warning",
    summary: decision.summary,
    payload: { status: decision.status, owner: decision.owner, highRisk: decision.highRisk },
  }));
  const decidedAt = iso();
  await run(`UPDATE submissions SET status = ?, owner = ?, high_risk = ?, risk_flag = ?, decision = ?, decided_at = ?, updated_at = ? WHERE id = ?`,
    [decision.status, decision.owner, decision.highRisk ? 1 : 0, (risk as RiskAssessment | null)?.flag ? 1 : 0, JSON.stringify({ summary: decision.summary }), decidedAt, decidedAt, id]);
  await audit({ submissionId: id, ref: sub.ref, actor: "rule engine", action: "Decision", detail: decision.summary, from: "processing", to: decision.owner ? `${decision.status} (${decision.owner})` : decision.status, at: decidedAt });
  // The reviewer's briefing. Advisory: it is written from the findings the decision already made,
  // and never feeds back into them.
  if (decision.owner === "internal") {
    const brief = await reviewBrief({ findings, risk: risk as RiskAssessment | null, form: sub.form, attempt: sub.attempt, offline: opts.offline });
    await run(`UPDATE submissions SET review_brief = ? WHERE id = ?`, [JSON.stringify(brief), id]);
  }
  if (decision.status === "approved") await upsertMaster({ ...sub }, decidedAt);
  if (decision.status === "rejected" && opts.blocklist !== false) {
    await addToBlocklist(sub, decision.summary, decidedAt);
    await audit({ submissionId: id, ref: sub.ref, actor: "rule engine", action: "Blocklisted", detail: "Email, tax ID and bank account can no longer register.", at: decidedAt });
  }

  // 7 Communication
  await stage("communication", "Working out who needs to hear what", async (progress) => {
    await progress({ waiting: "Sending through the email queue" });
    const messages = await dispatch({ submissionId: id, ref: sub.ref, email: sub.email, form: sub.form, decision, findings, at: now(), offline: opts.offline });
    const vendor = messages.find((m) => m.type !== "admin_alert");
    const suppressed = vendor?.state === "suppressed";
    return {
      state: suppressed ? "warning" : "passed",
      summary: suppressed ? "Send suppressed. Nothing went to the vendor." : `${label(vendor?.type)} ${vendor?.state ?? "sent"}.`,
      payload: { messages },
    };
  });

  await emit(id, "run", "done", { status: decision.status, owner: decision.owner }, undefined, iso());
}

function label(type?: string) {
  return { fix: "Correction email", holding: "Holding message", approval: "Approval notice", rejection: "Rejection notice" }[type ?? ""] ?? "Message";
}

export async function eventsFor(submissionId: string, after = 0) {
  return all<{ seq: number; stage: string; state: string; payload: string | null; at: string; duration_ms: number | null }>(
    `SELECT seq, stage, state, payload, at, duration_ms FROM run_events WHERE submission_id = ? AND seq > ? ORDER BY seq`, [submissionId, after],
  );
}

export function startRun(id: string) {
  // The response returns at once and the run view follows the event log. after() keeps the work
  // alive past the response on serverless hosts.
  after(() =>
    runPipeline(id).catch(async (e) => {
      console.error("[pipeline]", id, e);
      await emit(id, "run", "done", { error: (e as Error).message });
    }),
  );
}

export type { Submission };
