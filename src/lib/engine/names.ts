import { NAME_GREY, NAME_MATCH } from "./config";

const SUFFIXES: [RegExp, string][] = [
  [/\bprivate limited\b|\bpvt\s+ltd\b|\bprivate ltd\b|\bpvt\s+limited\b|\bpvt\b/g, "pvtltd"],
  [/\blimited liability partnership\b|\bllp\b/g, "llp"],
  [/\blimited liability company\b|\bllc\b/g, "llc"],
  [/\bpublic limited company\b|\bplc\b/g, "plc"],
  [/\blimited\b|\bltd\b/g, "ltd"],
  [/\bincorporated\b|\binc\b/g, "inc"],
  [/\bcorporation\b|\bcorp\b/g, "corp"],
  [/\bcompany\b|\bco\b/g, "co"],
];
const SUFFIX_TOKENS = new Set(["pvtltd", "llp", "llc", "plc", "ltd", "inc", "corp", "co"]);

export function normaliseName(name: string) {
  let s = name.toLowerCase().replace(/&/g, " and ").replace(/[.,()'"`/\\-]/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/^m s /, "");
  for (const [re, rep] of SUFFIXES) s = s.replace(re, rep);
  const tokens = s.split(" ").filter(Boolean);
  return {
    core: tokens.filter((t) => !SUFFIX_TOKENS.has(t)).join(" "),
    suffix: tokens.filter((t) => SUFFIX_TOKENS.has(t)).join(" "),
    display: tokens.map((t) => (t === "pvtltd" ? "private limited" : t)).join(" "),
  };
}

function levenshtein(a: string, b: string) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

const ratio = (a: string, b: string) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);
const sorted = (s: string) => s.split(" ").sort().join(" ");

/** 0 to 1 similarity on the name core, after suffixes are unified. Word order does not matter. */
export function nameSimilarity(a: string, b: string): number {
  const na = normaliseName(a);
  const nb = normaliseName(b);
  if (!na.core || !nb.core) return 0;
  return Math.round(Math.max(ratio(na.core, nb.core), ratio(sorted(na.core), sorted(nb.core))) * 100) / 100;
}

export type NameBand = "match" | "grey" | "mismatch";
export const nameBand = (score: number): NameBand =>
  score >= NAME_MATCH ? "match" : score >= NAME_GREY ? "grey" : "mismatch";
