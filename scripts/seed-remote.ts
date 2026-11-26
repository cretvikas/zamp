// Seeds the production database once. Reads DATABASE_URL and DATABASE_AUTH_TOKEN from .env.production.local.
// Hosted databases are never seeded on a request, because the seed takes longer than a request may run.
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd(), false);

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("Set DATABASE_URL and DATABASE_AUTH_TOKEN in .env.production.local");
  const { db, one } = await import("../src/lib/server/db");
  const { seedIfEmpty } = await import("../src/lib/server/seed");
  await db();
  console.log("Seeding. This makes no model calls and sends no email.");
  await seedIfEmpty();
  const n = await one<{ n: number }>(`SELECT COUNT(*) AS n FROM submissions`);
  console.log(`Done: ${n?.n} submissions.`);
  process.exit(0);
}
main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
