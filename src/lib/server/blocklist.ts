// Identities rejected as fraud. Stored only as hashes, and checked on every submission so a
// rejected business cannot simply register again.
import { blockIdentities } from "../engine/rules";
import { clean } from "../engine/validators";
import type { BlockHit, VendorForm } from "../types";
import { all, newId, nowIso, run } from "./db";
import { listMaster } from "./repo";
import { sha256 } from "./tokens";

type Kind = BlockHit["on"];
const hash = (kind: Kind, value: string) => sha256(`${kind}:${value}`);

function entries(email: string, form: VendorForm): [Kind, string][] {
  const ids = blockIdentities(email, form);
  return ([["email", ids.email], ["tax_id", ids.taxId], ["bank_account", ids.account]] as [Kind, string | null][])
    .filter((e): e is [Kind, string] => !!e[1]);
}

export async function findBlock(email: string, form: VendorForm): Promise<BlockHit | null> {
  for (const [kind, value] of entries(email, form)) {
    const row = (await all<{ ref: string | null; reason: string }>(
      `SELECT ref, reason FROM blocklist WHERE kind = ? AND value_hash = ? LIMIT 1`, [kind, hash(kind, value)],
    ))[0];
    if (row) return { on: kind, ref: row.ref, reason: row.reason };
  }
  return null;
}

/**
 * Blocklists the identity behind a fraud rejection. A tax ID or bank account that belongs to an
 * approved vendor is left off: it was borrowed from them, and blocking it would lock out the real owner.
 */
export async function addToBlocklist(sub: { id: string; ref: string; email: string; form: VendorForm }, reason: string, at = nowIso()) {
  const master = await listMaster();
  const owned = new Set(master.flatMap((v) => [`tax_id:${clean(v.taxId)}`, `bank_account:${clean(v.accountNumber)}`]));
  for (const [kind, value] of entries(sub.email, sub.form)) {
    if (owned.has(`${kind}:${value}`)) continue;
    await run(
      `INSERT INTO blocklist (id, kind, value_hash, submission_id, ref, reason, created_at) VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(kind, value_hash) DO NOTHING`,
      [newId("blk"), kind, hash(kind, value), sub.id, sub.ref, reason, at],
    );
  }
}
