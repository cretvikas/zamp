import fs from "node:fs";
import path from "node:path";
import { nameSimilarity } from "../engine/names";
import type { BankResult, SanctionsResult, VendorForm } from "../types";

/**
 * Mock penny-drop. Production would call a verification provider. The directory answers with the
 * name it holds; accounts it knows are listed here, and every other account echoes the form.
 */
const DIRECTORY: Record<string, string | null> = {
  "50100998877661": "Unrelated Holdings",
  "000000000000": null,
};

export function mockBankCheck(form: VendorForm): BankResult {
  const account = (form.accountNumber ?? "").replace(/\s/g, "");
  const holder = account in DIRECTORY ? DIRECTORY[account] : form.accountHolder ?? null;
  return { holderName: holder, simulated: true };
}

/**
 * Local fuzzy screen. Uses data/sdn.csv (the public OFAC SDN file) when present; otherwise a small
 * clearly fictional fixture so the outcomes can be demonstrated without shipping the list.
 */
const FIXTURE: { name: string; program: string }[] = [
  { name: "Sagar Maritime Holdings", program: "FICTIONAL-DEMO" },
  { name: "Volta Meridian Trading FZE", program: "FICTIONAL-DEMO" },
];

let cached: { list: { name: string; program: string }[]; source: string } | null = null;

function loadList() {
  if (cached) return cached;
  const file = path.join(process.cwd(), "data", "sdn.csv");
  if (fs.existsSync(file)) {
    const list = fs.readFileSync(file, "utf8").split("\n").flatMap((line) => {
      const cols = line.match(/("([^"]*)"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").trim()) ?? [];
      return cols[1] && cols[1] !== "-0-" ? [{ name: cols[1], program: cols[3] || "SDN" }] : [];
    });
    cached = { list, source: `OFAC SDN list (${list.length} entries)` };
  } else {
    cached = { list: FIXTURE, source: "demo watchlist (fictional entries)" };
  }
  return cached;
}

export function sanctionsScreen(form: VendorForm): SanctionsResult {
  const { list, source } = loadList();
  const names = [form.legalName, form.tradeName].filter(Boolean) as string[];
  let best: SanctionsResult["match"] = null;
  for (const entry of list) {
    for (const n of names) {
      const score = nameSimilarity(n, entry.name);
      if (score >= 0.8 && (!best || score > best.score)) best = { name: entry.name, program: entry.program, score };
    }
  }
  return { query: names.join(", "), match: best, source };
}
