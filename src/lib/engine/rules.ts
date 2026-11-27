// The check engine. Pure functions only: no I/O, no model calls, no clock.
//
// Every check lands in one of four buckets:
//   block  - fraud. Rejected, and the identity is blocklisted so it cannot register again.
//   fix    - a minor problem the vendor can correct through a scoped link.
//   review - something a human has to look at.
//   pass / note / na - nothing to do.
import type {
  BlockHit, DocKind, Extraction, FieldKey, Finding, MasterSignals, MasterVendor, RuleId, SanctionsResult, VendorForm,
} from "../types";
import {
  CONFIDENCE_THRESHOLD, COUNTRIES, DOC_LABELS, FIELD_LABELS, requiredDocs, requiredFields,
} from "./config";
import { nameBand, nameSimilarity, normaliseName } from "./names";
import {
  clean, crnIssue, einIssue, gstinIssue, ifscIssue, panIssue, routingIssue, sortCodeIssue, ukVatIssue,
} from "./validators";

export interface RuleInput {
  form: VendorForm;
  docs: Partial<Record<DocKind, Extraction>>;
  uploaded: DocKind[];
  master: MasterSignals;
  sanctions: SanctionsResult | null;
  /** First blocklist entry this submission matches, if any. */
  blocked: BlockHit | null;
}

export type Stage = "intake" | "extraction" | "validation" | "cross_checks";

interface Rule {
  id: RuleId;
  title: string;
  stage: Stage;
  deps: { fields: FieldKey[]; docs: DocKind[] };
  run(i: RuleInput): Omit<Finding, "ruleId" | "title">;
}

const ALL_DOCS: DocKind[] = ["bank_proof", "tax_doc", "incorporation"];
const val = (d: Extraction | undefined, k: string) => d?.fields[k]?.value ?? null;
const pass = (internal: string, evidence?: Record<string, unknown>) => ({ outcome: "pass" as const, internal, evidence });
const na = (internal: string) => ({ outcome: "na" as const, internal });
const usable = (d?: Extraction) => !!d && d.legible && d.confidence >= CONFIDENCE_THRESHOLD && d.detectedType !== "unknown";
const taxIdOf = (form: VendorForm) => clean(form.country === "US" ? form.ein : form.country === "UK" ? form.crn : form.pan);

const EXPECTED: Record<DocKind, string[]> = {
  bank_proof: ["cancelled_cheque", "bank_letter"],
  tax_doc: ["pan_card", "gst_certificate", "w9", "w8", "vat_certificate"],
  incorporation: ["certificate_of_incorporation", "articles"],
};

const NOT_CURABLE = "This decision cannot be corrected by resubmitting.";

export const RULES: Rule[] = [
  // ---------- FIX: things the vendor can correct ----------
  {
    id: "C01", title: "Required fields and documents", stage: "intake",
    deps: { fields: requiredFieldsAll(), docs: ALL_DOCS },
    run({ form, uploaded }) {
      const fields = requiredFields(form.country).filter((k) => !String(form[k] ?? "").trim());
      const docs = requiredDocs(form).filter((d) => !uploaded.includes(d));
      if (!fields.length && !docs.length) return pass("Every required field and document is here.");
      const parts: string[] = [];
      if (fields.length) parts.push(`fill in your ${list(fields.map((k) => FIELD_LABELS[k].toLowerCase()))}`);
      if (docs.length) parts.push(`upload your ${list(docs.map((d) => DOC_LABELS[d].toLowerCase()))}`);
      return {
        outcome: "fix",
        internal: `Missing: ${[...fields.map((k) => FIELD_LABELS[k]), ...docs.map((d) => DOC_LABELS[d])].join(", ")}.`,
        vendorMessage: `Your form is not complete yet. Please ${parts.join(", and ")}.`,
        reopenFields: fields,
        reopenDocs: docs,
      };
    },
  },
  {
    id: "C02", title: "Documents readable and of the right type", stage: "extraction",
    deps: { fields: ["country"], docs: ALL_DOCS },
    run({ form, docs, uploaded }) {
      const problems: { kind: DocKind; internal: string; vendor: string }[] = [];
      for (const kind of uploaded) {
        const d = docs[kind];
        if (!d) continue;
        const label = DOC_LABELS[kind].toLowerCase();
        if (!d.legible || d.confidence < CONFIDENCE_THRESHOLD) {
          problems.push({ kind, internal: `${DOC_LABELS[kind]}: unreadable (confidence ${d.confidence.toFixed(2)})`, vendor: `Your ${label} was too blurry to read. Please upload a clearer copy.` });
        } else if (!EXPECTED[kind].includes(d.detectedType)) {
          problems.push({ kind, internal: `${DOC_LABELS[kind]}: wrong type (${d.detectedType})`, vendor: `The file you uploaded as your ${label} does not look like one. Please upload the right document.` });
        } else if (kind === "tax_doc" && form.country === "US" && d.detectedType === "w8") {
          problems.push({ kind, internal: "Claims US status but submitted a W-8.", vendor: "US vendors need to provide a W-9, and you uploaded a W-8 form. Please upload a completed W-9." });
        } else if (kind === "tax_doc" && form.country === "US" && val(d, "signaturePresent") !== "true") {
          problems.push({ kind, internal: "W-9 is unsigned.", vendor: "Your W-9 is not signed. Please sign it and upload it again." });
        }
      }
      if (!problems.length) return pass(`All documents read cleanly, above the ${CONFIDENCE_THRESHOLD.toFixed(2)} confidence threshold.`);
      return {
        outcome: "fix",
        internal: problems.map((p) => p.internal).join("; "),
        vendorMessage: problems.map((p) => p.vendor).join(" "),
        reopenDocs: problems.map((p) => p.kind),
      };
    },
  },
  {
    id: "C03", title: "Field formats", stage: "validation",
    deps: { fields: ["pan", "gstin", "ifsc", "ein", "routing", "crn", "vat", "sortCode"], docs: [] },
    run({ form }) {
      const checks: [FieldKey, (v: string) => string | null][] =
        form.country === "US" ? [["ein", einIssue], ["routing", routingIssue]]
          : form.country === "UK" ? [["crn", crnIssue], ["vat", ukVatIssue], ["sortCode", sortCodeIssue]]
            : [["pan", panIssue], ["gstin", gstinIssue], ["ifsc", ifscIssue]];
      const issues: { field: FieldKey; msg: string }[] = [];
      for (const [field, check] of checks) {
        const v = form[field];
        const issue = v ? check(v) : null;
        if (issue) issues.push({ field, msg: `The ${FIELD_LABELS[field]} you entered (${v}) is not valid. ${issue}` });
      }
      if (form.country === "IN" && form.gstin && form.pan && !gstinIssue(form.gstin) && !panIssue(form.pan)) {
        const embedded = clean(form.gstin).slice(2, 12);
        if (embedded !== clean(form.pan)) {
          issues.push({ field: "pan", msg: `The PAN inside your GSTIN (${embedded}) is not the PAN you entered (${clean(form.pan)}). Please check both and correct whichever is wrong.` });
        }
      }
      if (!issues.length) return pass("Identifiers pass their format and checksum rules.");
      const fields = [...new Set(issues.flatMap((i) => (i.msg.includes("inside your GSTIN") ? ["pan", "gstin"] as FieldKey[] : [i.field])))];
      return {
        outcome: "fix",
        internal: issues.map((i) => i.msg).join(" "),
        vendorMessage: issues.map((i) => i.msg).join(" "),
        reopenFields: fields,
      };
    },
  },
  {
    id: "C04", title: "Form against documents", stage: "cross_checks",
    deps: { fields: ["pan", "gstin", "ein", "vat", "accountNumber", "ifsc", "routing", "sortCode"], docs: ["tax_doc", "bank_proof"] },
    run({ form, docs }) {
      const rows: { label: string; key: FieldKey; doc: DocKind; submitted: string; extracted: string }[] = [];
      const tax = docs.tax_doc;
      if (usable(tax)) {
        const keys: FieldKey[] = form.country === "IN" ? ["pan", "gstin"] : form.country === "US" ? ["ein"] : ["vat"];
        for (const key of keys) {
          const onDoc = val(tax, key);
          const submitted = form[key];
          if (onDoc && submitted && clean(onDoc).replace(/^GB/, "") !== clean(submitted).replace(/^GB/, "")) {
            rows.push({ label: FIELD_LABELS[key], key, doc: "tax_doc", submitted, extracted: onDoc });
          }
        }
      }
      const bank = docs.bank_proof;
      if (usable(bank)) {
        const code: FieldKey = form.country === "IN" ? "ifsc" : form.country === "US" ? "routing" : "sortCode";
        for (const key of ["accountNumber", code] as FieldKey[]) {
          const onDoc = val(bank, key);
          const submitted = form[key];
          if (onDoc && submitted && clean(onDoc) !== clean(submitted)) {
            rows.push({ label: FIELD_LABELS[key], key, doc: "bank_proof", submitted, extracted: onDoc });
          }
        }
      }
      if (!rows.length) return pass("Tax IDs and bank details on the documents equal the form.");
      return {
        outcome: "fix",
        internal: rows.map((r) => `${r.label}: form ${r.submitted}, ${DOC_LABELS[r.doc].toLowerCase()} ${r.extracted}`).join("; "),
        vendorMessage: rows
          .map((r) => `The ${r.label} you entered (${r.submitted}) does not match your ${DOC_LABELS[r.doc].toLowerCase()} (${r.extracted}).`)
          .join(" ") + " Please correct the form, or upload the right document.",
        reopenFields: [...new Set(rows.map((r) => r.key))],
        reopenDocs: [...new Set(rows.map((r) => r.doc))],
        evidence: { rows: rows.map((r) => ({ label: r.label, submitted: r.submitted, extracted: r.extracted, source: DOC_LABELS[r.doc] })) },
      };
    },
  },
  {
    id: "C05", title: "Business name on the documents", stage: "cross_checks",
    deps: { fields: ["legalName", "tradeName"], docs: ["tax_doc", "incorporation"] },
    run({ form, docs }) {
      if (!form.legalName) return na("No legal name to compare.");
      const sources: { label: string; kind: DocKind; name: string | null }[] = [
        { label: "Tax document", kind: "tax_doc", name: usable(docs.tax_doc) ? val(docs.tax_doc, "legalName") : null },
        { label: "Incorporation proof", kind: "incorporation", name: usable(docs.incorporation) ? val(docs.incorporation, "legalName") : null },
      ];
      const rows = sources.filter((s) => s.name).map((s) => {
        const score = Math.max(nameSimilarity(form.legalName!, s.name!), form.tradeName ? nameSimilarity(form.tradeName, s.name!) : 0);
        return { ...s, score, band: nameBand(score) };
      });
      if (!rows.length) return na("No names could be read from the documents.");
      const evidence = {
        form: form.legalName,
        normalised: normaliseName(form.legalName).display,
        names: rows.map((r) => ({ label: r.label, name: r.name, normalised: normaliseName(r.name!).display, score: r.score, band: r.band })),
      };
      // A completely different name means the documents may belong to another business: a human looks.
      const mismatch = rows.find((r) => r.band === "mismatch");
      if (mismatch) {
        return {
          outcome: "review", risk: "high",
          internal: `${mismatch.label} shows "${mismatch.name}", which is not "${form.legalName}" (similarity ${mismatch.score.toFixed(2)}).`,
          recommendedAction: "Check whether the documents belong to this business before deciding.",
          reopenDocs: [mismatch.kind],
          evidence,
        };
      }
      // Close but not equal is treated as a typo the vendor can fix.
      const grey = rows.find((r) => r.band === "grey");
      if (grey) {
        return {
          outcome: "fix",
          internal: `${grey.label} shows "${grey.name}", close to "${form.legalName}" (similarity ${grey.score.toFixed(2)}).`,
          vendorMessage: `The business name on your ${grey.label.toLowerCase()} ("${grey.name}") is slightly different from the name you entered ("${form.legalName}"). Please correct the name on the form, or upload a copy in the registered name.`,
          reopenFields: ["legalName"],
          reopenDocs: [grey.kind],
          evidence,
        };
      }
      const exact = rows.every((r) => r.name!.trim() === form.legalName!.trim());
      return {
        outcome: exact ? "pass" : "note",
        internal: exact ? "Names are identical everywhere." : "Names match after normalising case, punctuation and company suffixes.",
        evidence,
      };
    },
  },

  // ---------- REVIEW: needs a human ----------
  {
    id: "C06", title: "Bank account holder", stage: "cross_checks",
    deps: { fields: ["accountHolder", "legalName", "tradeName"], docs: ["bank_proof"] },
    run({ form, docs }) {
      const legal = form.legalName ?? "";
      if (!legal) return na("No legal name to compare.");
      const onDoc = usable(docs.bank_proof) ? val(docs.bank_proof, "holderName") : null;
      const score = (n: string) => Math.max(nameSimilarity(legal, n), form.tradeName ? nameSimilarity(form.tradeName, n) : 0);
      const candidates = [
        { name: onDoc, source: "Bank proof" },
        { name: form.accountHolder ?? null, source: "Form" },
      ].filter((c): c is { name: string; source: string } => !!c.name);
      const worst = candidates.map((c) => ({ ...c, score: score(c.name), band: nameBand(score(c.name)) })).sort((a, b) => a.score - b.score)[0];
      if (!worst || worst.band === "match") {
        const exact = candidates.every((c) => c.name.trim() === legal.trim());
        return {
          outcome: exact ? "pass" : "note",
          internal: exact ? "Account holder matches the legal name." : "Account holder matches the legal name after normalising case, punctuation and company suffixes.",
          evidence: { holder: onDoc ?? form.accountHolder },
        };
      }
      return {
        outcome: "review", risk: worst.band === "mismatch" ? "high" : "medium",
        internal: `Account is held by "${worst.name}" (${worst.source.toLowerCase()}), not "${legal}" (similarity ${worst.score.toFixed(2)}).${worst.band === "mismatch" ? " Possible personal account." : ""}`,
        recommendedAction: "Request a bank letter or cheque in the registered legal name.",
        reopenDocs: ["bank_proof"],
        evidence: { rows: [{ label: "Account holder", submitted: legal, extracted: worst.name, source: worst.source }] },
      };
    },
  },

  // ---------- BLOCK: fraud, and never again ----------
  {
    id: "C07", title: "Blocklist", stage: "cross_checks",
    deps: { fields: ["contactEmail", "pan", "ein", "crn", "accountNumber"], docs: [] },
    run({ blocked }) {
      if (!blocked) return pass("Not on the blocklist.");
      const what = { email: "contact email", tax_id: "tax ID", bank_account: "bank account" }[blocked.on];
      return {
        outcome: "block", risk: "high",
        internal: `The ${what} is on the blocklist (from ${blocked.ref ?? "an earlier rejection"}).`,
        vendorMessage: `We are unable to onboard this business. ${NOT_CURABLE}`,
        evidence: { ...blocked },
      };
    },
  },
  {
    id: "C08", title: "Sanctions screen", stage: "cross_checks",
    deps: { fields: ["legalName", "tradeName"], docs: [] },
    run({ sanctions }) {
      if (!sanctions) return na("Sanctions screen did not run.");
      if (!sanctions.match) return pass(`No match in ${sanctions.source}.`);
      const { name, program, score } = sanctions.match;
      if (score >= 0.92) {
        return {
          outcome: "block", risk: "high",
          internal: `Strong sanctions match: "${name}" (${program}), similarity ${score.toFixed(2)}.`,
          vendorMessage: `We are unable to onboard this business because it matches an entry on a government sanctions list. ${NOT_CURABLE}`,
          evidence: { ...sanctions.match, source: sanctions.source },
        };
      }
      return {
        outcome: "review", risk: "high",
        internal: `Possible sanctions match: "${name}" (${program}), similarity ${score.toFixed(2)}.`,
        evidence: { ...sanctions.match, source: sanctions.source },
      };
    },
  },
  {
    id: "C09", title: "Existing vendor records", stage: "cross_checks",
    deps: { fields: ["legalName", "pan", "ein", "crn", "accountNumber", "ifsc", "routing", "sortCode"], docs: [] },
    run({ master, form }) {
      if (master.duplicates.length) {
        const d = master.duplicates[0];
        return {
          outcome: "block", risk: "high",
          internal: `The ${d.on === "tax_id" ? "tax ID" : "bank account"} already belongs to ${d.vendorName}, a different business. Identity reuse.`,
          vendorMessage: `We are unable to onboard this business because some of its details are already registered to another vendor. ${NOT_CURABLE}`,
          evidence: { duplicates: master.duplicates },
        };
      }
      const c = master.bankChange;
      if (!c) return pass("No other vendor uses this tax ID or bank account.");
      return {
        outcome: "review", risk: "high",
        internal: `Same tax ID as ${c.vendor.legalName}, different bank account. Textbook payment-fraud pattern.`,
        recommendedAction: `Verify by calling ${c.vendor.contactName} on ${c.vendor.contactPhone}, the contact already on file.`,
        evidence: {
          kind: "bank_change",
          vendor: c.vendor.legalName,
          contactName: c.vendor.contactName,
          contactPhone: c.vendor.contactPhone,
          rows: [
            { label: "Account number", old: c.vendor.accountNumber, next: c.next.accountNumber },
            { label: form.country === "US" ? "Routing number" : form.country === "UK" ? "Sort code" : "IFSC", old: c.vendor.bankCode, next: c.next.bankCode },
            { label: "Bank", old: c.vendor.bankName, next: c.next.bankName },
          ],
        },
      };
    },
  },
];

function requiredFieldsAll(): FieldKey[] {
  return [...new Set([...requiredFields("IN"), ...requiredFields("US"), ...requiredFields("UK")])];
}
function list(items: string[]) {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export const RULE_TITLES: Record<RuleId, string> = {
  ...Object.fromEntries(RULES.map((r) => [r.id, r.title])),
  C10: "Correction rounds",
  C11: "Plain-language corrections",
  C12: "Risk read",
} as Record<RuleId, string>;

/** A bank change on an existing vendor: verified by phone, and nothing is emailed to the submission address. */
export const isBankChange = (f: Finding) => f.ruleId === "C09" && f.outcome === "review";
export const hasBankChange = (findings: Finding[]) => findings.some(isBankChange);

export function runRule(rule: Rule, input: RuleInput): Finding {
  return { ruleId: rule.id, title: rule.title, ...rule.run(input) };
}

export function runRules(input: RuleInput, stage: Stage, only?: Set<RuleId>): Finding[] {
  return RULES.filter((r) => r.stage === stage && (!only || only.has(r.id))).map((r) => runRule(r, input));
}

/**
 * C10: a vendor gets two chances to correct. If corrections are still outstanding after that, a
 * human takes over instead of sending a third email.
 */
export const MAX_CORRECTION_ROUNDS = 2;
export function correctionRounds(attempt: number, findings: Finding[]): Finding {
  const base = { ruleId: "C10" as const, title: RULE_TITLES.C10 };
  const fixes = findings.filter((f) => f.outcome === "fix");
  if (!fixes.length || attempt <= MAX_CORRECTION_ROUNDS) return { ...base, outcome: "pass", internal: `Attempt ${attempt} of ${MAX_CORRECTION_ROUNDS + 1}.` };
  return {
    ...base, outcome: "review", risk: "medium",
    internal: `Still ${fixes.length} correction${fixes.length > 1 ? "s" : ""} outstanding after ${MAX_CORRECTION_ROUNDS} rounds.`,
    recommendedAction: "Contact the vendor directly, or decide on what is here.",
  };
}

/** C11: a build-time invariant, also asserted at runtime before anything is emailed. */
export function fixInvariantViolation(f: Finding): string | null {
  if (f.outcome !== "fix") return null;
  if (!f.vendorMessage?.trim()) return `${f.ruleId} has no vendor message`;
  if (/\b[RC]\d{2}\b|[{}]/.test(f.vendorMessage)) return `${f.ruleId} leaks a check ID or JSON`;
  if (!f.reopenFields?.length && !f.reopenDocs?.length) return `${f.ruleId} names nothing to reopen`;
  return null;
}

/** Which checks a linked resubmission must re-run, given what the vendor actually changed. */
export function affectedRules(fields: FieldKey[], docs: DocKind[]): Set<RuleId> {
  const out = new Set<RuleId>();
  for (const r of RULES) {
    if (r.deps.fields.some((f) => fields.includes(f)) || r.deps.docs.some((d) => docs.includes(d))) out.add(r.id);
  }
  // Fraud screens are cheap and must never be carried over.
  out.add("C07"); out.add("C08"); out.add("C09");
  return out;
}

export function masterSignals(form: VendorForm, vendors: MasterVendor[]): MasterSignals {
  const taxId = taxIdOf(form);
  const account = clean(form.accountNumber);
  const out: MasterSignals = { duplicates: [], bankChange: null };
  for (const v of vendors) {
    const sameTax = !!taxId && clean(v.taxId) === taxId;
    const sameAccount = !!account && clean(v.accountNumber) === account;
    const sameName = nameBand(nameSimilarity(v.legalName, form.legalName ?? "")) === "match";
    if (sameTax && account && !sameAccount) {
      if (sameName) {
        out.bankChange = {
          vendor: v,
          next: {
            accountNumber: form.accountNumber ?? "",
            bankCode: (form.country === "US" ? form.routing : form.country === "UK" ? form.sortCode : form.ifsc) ?? "",
            bankName: form.bankName ?? "",
          },
        };
      } else out.duplicates.push({ vendorName: v.legalName, on: "tax_id" });
    } else if (!sameTax && sameAccount) {
      out.duplicates.push({ vendorName: v.legalName, on: "bank_account" });
    } else if (sameTax && sameAccount && !sameName) {
      out.duplicates.push({ vendorName: v.legalName, on: "tax_id" });
    }
  }
  return out;
}

/** The identifiers a fraud rejection puts on the blocklist. */
export function blockIdentities(email: string, form: VendorForm) {
  return {
    email: email.trim().toLowerCase() || null,
    taxId: taxIdOf(form) || null,
    account: clean(form.accountNumber) || null,
  };
}

export { COUNTRIES };
