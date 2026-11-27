// Deletes every submission and everything attached to it, and resets the vendor master to the
// seeded vendors. Runs against .env.production.local. Pass --yes to delete; without it, only counts.
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), false);

const TABLES = ["documents", "extractions", "rule_results", "risk_assessments", "correction_tokens", "run_events", "communications", "audit_log", "blocklist", "submissions"];

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set in .env.production.local");
  process.env.VG_SKIP_SEED = "1";
  const { db, one, batch, newId } = await import("../src/lib/server/db");
  const { MASTER } = await import("../src/lib/packs/scenarios");
  await db();
  for (const t of [...TABLES, "vendors"]) {
    const n = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`);
    console.log(`${t.padEnd(18)} ${n?.n}`);
  }
  if (!process.argv.includes("--yes")) return console.log("Counted only. Pass --yes to delete.");

  const now = new Date().toISOString();
  await batch([
    ...TABLES.map((t) => `DELETE FROM ${t}`),
    "DELETE FROM vendors",
    ...MASTER.map((v) => ({
      sql: `INSERT INTO vendors (id, legal_name, country, tax_id, account_number, bank_code, bank_name, contact_name, contact_email, contact_phone, approved_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      args: [newId("ven"), v.legalName, v.country, v.taxId, v.accountNumber, v.bankCode, v.bankName, v.contactName, v.contactEmail, v.contactPhone, now],
    })),
  ]);
  console.log("Deleted. Remaining:");
  for (const t of ["submissions", "communications", "vendors"]) {
    const n = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`);
    console.log(`${t.padEnd(18)} ${n?.n}`);
  }
  process.exit(0);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
