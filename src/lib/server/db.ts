import { createClient, type Client, type InStatement, type InValue } from "@libsql/client";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY, legal_name TEXT NOT NULL, country TEXT NOT NULL, tax_id TEXT NOT NULL,
  account_number TEXT NOT NULL, bank_code TEXT NOT NULL, bank_name TEXT NOT NULL,
  contact_name TEXT NOT NULL, contact_email TEXT NOT NULL, contact_phone TEXT NOT NULL,
  source_submission_id TEXT, approved_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY, ref TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 1, previous_id TEXT,
  email TEXT NOT NULL, form TEXT NOT NULL DEFAULT '{}', step INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft', owner TEXT, high_risk INTEGER NOT NULL DEFAULT 0,
  risk_flag INTEGER NOT NULL DEFAULT 0, decision TEXT, changed TEXT, review_brief TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, submitted_at TEXT, decided_at TEXT, opened_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sub_ref ON submissions(ref, attempt);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, kind TEXT NOT NULL, filename TEXT NOT NULL,
  mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB NOT NULL, carried_from TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_doc_sub ON documents(submission_id);
CREATE TABLE IF NOT EXISTS extractions (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, document_id TEXT NOT NULL, kind TEXT NOT NULL,
  data TEXT NOT NULL, carried INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ext_sub ON extractions(submission_id);
CREATE TABLE IF NOT EXISTS rule_results (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, rule_id TEXT NOT NULL, title TEXT NOT NULL,
  outcome TEXT NOT NULL, risk TEXT, evidence TEXT, vendor_message TEXT, internal_message TEXT NOT NULL,
  reopen_fields TEXT, reopen_docs TEXT, recommended_action TEXT, carried INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, UNIQUE(submission_id, rule_id)
);
CREATE TABLE IF NOT EXISTS risk_assessments (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL UNIQUE, model TEXT NOT NULL, prompt_version TEXT NOT NULL,
  score REAL NOT NULL, flag INTEGER NOT NULL, categories TEXT NOT NULL, reasons TEXT NOT NULL,
  verdict TEXT NOT NULL DEFAULT 'open', dismissal_reason TEXT, simulated INTEGER NOT NULL DEFAULT 0,
  error TEXT, created_at TEXT NOT NULL, decided_at TEXT
);
CREATE TABLE IF NOT EXISTS correction_tokens (
  id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, submission_id TEXT NOT NULL, bound_email TEXT NOT NULL,
  scope TEXT NOT NULL, issued_at TEXT NOT NULL, expires_at TEXT NOT NULL, consumed_at TEXT
);
CREATE TABLE IF NOT EXISTS run_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, submission_id TEXT NOT NULL, stage TEXT NOT NULL, state TEXT NOT NULL,
  payload TEXT, at TEXT NOT NULL, duration_ms INTEGER
);
CREATE INDEX IF NOT EXISTS idx_ev_sub ON run_events(submission_id, seq);
CREATE TABLE IF NOT EXISTS communications (
  id TEXT PRIMARY KEY, submission_id TEXT NOT NULL, type TEXT NOT NULL, recipient TEXT NOT NULL,
  template_version TEXT NOT NULL, subject TEXT, body TEXT, cta_url TEXT, cta_label TEXT, scope TEXT,
  send_state TEXT NOT NULL, provider_message_id TEXT, suppression_reason TEXT, attempt INTEGER NOT NULL DEFAULT 1,
  automated INTEGER NOT NULL DEFAULT 1, simulated INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, sent_at TEXT,
  UNIQUE(submission_id, type, attempt)
);
CREATE INDEX IF NOT EXISTS idx_comm_sub ON communications(submission_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, submission_id TEXT, ref TEXT, actor TEXT NOT NULL, action TEXT NOT NULL,
  detail TEXT, from_status TEXT, to_status TEXT, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_ref ON audit_log(ref);
CREATE TABLE IF NOT EXISTS blocklist (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, value_hash TEXT NOT NULL, submission_id TEXT, ref TEXT,
  reason TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(kind, value_hash)
);
`;

type Globals = { client?: Client; ready?: Promise<Client>; seeding?: AsyncLocalStorage<boolean> };
const g = globalThis as unknown as { __vg?: Globals };
const store: Globals = (g.__vg ??= {});
const seeding = (store.seeding ??= new AsyncLocalStorage<boolean>());

/** Inside this scope queries skip the readiness wait, because they are what readiness is waiting for. */
export const duringSeed = <T,>(fn: () => Promise<T>) => seeding.run(true, fn);
const client = () => (seeding.getStore() ? Promise.resolve(connect()) : db());

function connect(): Client {
  if (store.client) return store.client;
  let url = process.env.DATABASE_URL;
  if (!url) {
    const dir = path.join(process.cwd(), "data");
    fs.mkdirSync(dir, { recursive: true });
    url = `file:${path.join(dir, "vendorgate.db").replace(/\\/g, "/")}`;
  }
  store.client = createClient({ url, authToken: process.env.DATABASE_AUTH_TOKEN || undefined });
  return store.client;
}

async function init(): Promise<Client> {
  const c = connect();
  if (c.protocol === "file") {
    await c.execute("PRAGMA journal_mode=WAL").catch(() => {});
    await c.execute("PRAGMA busy_timeout=5000").catch(() => {});
  }
  await c.executeMultiple(SCHEMA);
  // Databases created before opened_at existed get the column here. It fails harmlessly once present.
  await c.execute("ALTER TABLE submissions ADD COLUMN opened_at TEXT").catch(() => {});
  await c.execute("ALTER TABLE communications ADD COLUMN in_reply_to TEXT").catch(() => {});
  await c.execute("ALTER TABLE submissions ADD COLUMN review_brief TEXT").catch(() => {});
  // Hosted databases are seeded once by scripts/seed-remote.ts, not on a request.
  if (!process.env.VG_SKIP_SEED && c.protocol === "file") {
    const { seedIfEmpty } = await import("./seed");
    await duringSeed(seedIfEmpty);
  }
  return c;
}

export function db(): Promise<Client> {
  return (store.ready ??= init().catch((e) => {
    store.ready = undefined;
    throw e;
  }));
}

export type Row = Record<string, unknown>;

export async function all<T = Row>(sql: string, args: InValue[] = []): Promise<T[]> {
  const c = await client();
  const r = await c.execute({ sql, args });
  return r.rows.map((row) => Object.fromEntries(r.columns.map((col) => [col, row[col]]))) as T[];
}
export async function one<T = Row>(sql: string, args: InValue[] = []): Promise<T | null> {
  return (await all<T>(sql, args))[0] ?? null;
}
export async function run(sql: string, args: InValue[] = []) {
  const c = await client();
  return c.execute({ sql, args });
}
export async function batch(statements: InStatement[]) {
  const c = await client();
  return c.batch(statements, "write");
}

export const nowIso = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
export const j = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
export const pj = <T,>(v: unknown, fallback: T): T => {
  if (typeof v !== "string" || !v) return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return fallback;
  }
};
