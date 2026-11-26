// The rule engine. Pure functions only: no I/O, no model calls, no clock.
import type {
  BankResult, DocKind, Extraction, FieldKey, Finding, MasterSignals, MasterVendor, RuleId, SanctionsResult, VendorForm,
} from "../types";
import {
  CONFIDENCE_THRESHOLD, COUNTRIES, DOC_LABELS, ENTITY_PAN, FIELD_LABELS, GST_STATES, PAN_HOLDER, requiredDocs, requiredFields,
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
  bank: BankResult | null;
  sanctions: SanctionsResult | null;
}

export type Stage = "intake" | "extraction" | "validation" | "cross_checks" | "bank_check";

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

const EXPECTED: Record<DocKind, string[]> = {
  bank_proof: ["cancelled_cheque", "bank_letter"],
  tax_doc: ["pan_card", "gst_certificate", "w9", "w8", "vat_certificate"],
  incorporation: ["certificate_of_incorporation", "articles"],
};

export const RULES: Rule[] = [
  {
    id: "R01", title: "Required fields", stage: "intake",
    deps: { fields: requiredFieldsAll(), docs: [] },
    run({ form }) {
      const missing = requiredFields(form.country).filter((k) => !String(form[k] ?? "").trim());
      if (!missing.length) return pass("Every required field is filled in.");
      const names = missing.map((k) => FIELD_LABELS[k]);
      return {
        outcome: "fix",
        internal: `Missing: ${names.join(", ")}.`,
        vendorMessage: `We still need your ${list(names.map((n) => n.toLowerCase()))}. Please fill ${missing.length > 1 ? "these" : "this"} in.`,
        reopenFields: missing,
      };
    },
  },
  {
    id: "R02", title: "Required documents", stage: "intake",
    deps: { fields: ["country", "entityType"], docs: ALL_DOCS },
    run({ form, uploaded }) {
      const missing = requiredDocs(form).filter((d) => !uploaded.includes(d));
      if (!missing.length) return pass("Every required document is uploaded.");
      const names = missing.map((d) => DOC_LABELS[d]);
      return {
        outcome: "fix",
        internal: `Missing: ${names.join(", ")}.`,
        vendorMessage: `We still need your ${list(names.map((n) => n.toLowerCase()))}. Please upload ${missing.length > 1 ? "them" : "it"}.`,
        reopenDocs: missing,
      };
    },
  },
  {
    id: "R03", title: "Document legibility and type", stage: "extraction",
    deps: { fields: [], docs: ALL_DOCS },
    run({ docs, uploaded }) {
      const bad: { kind: DocKind; why: "blurry" | "wrong_type" }[] = [];
      for (const kind of uploaded) {
        const d = docs[kind];
        if (!d) continue;
        if (!d.legible || d.confidence < CONFIDENCE_THRESHOLD) bad.push({ kind, why: "blurry" });
        else if (!EXPECTED[kind].includes(d.detectedType)) bad.push({ kind, why: "wrong_type" });
      }
      if (!bad.length) return pass("All documents read cleanly, above the 0.70 confidence threshold.");
      return {
        outcome: "fix",
        internal: bad.map((b) => `${DOC_LABELS[b.kind]}: ${b.why === "blurry" ? `unreadable (confidence ${(docs[b.kind]?.confidence ?? 0).toFixed(2)})` : `wrong type (${docs[b.kind]?.detectedType})`}`).join("; "),
        vendorMessage: bad
          .map((b) => b.why === "blurry"
            ? `Your ${DOC_LABELS[b.kind].toLowerCase()} was too blurry to read. Please upload a clearer copy.`
            : `The file you uploaded as your ${DOC_LABELS[b.kind].toLowerCase()} does not look like one. Please upload the right document.`)
          .join(" "),
        reopenDocs: bad.map((b) => b.kind),
      };
    },
  },
  {
    id: "R04", title: "PAN format", stage: "validation",
    deps: { fields: ["pan"], docs: [] },
    run({ form }) {
      if (form.country !== "IN") return na("Applies to India only.");
      if (!form.pan) return na("No PAN to check.");
      const issue = panIssue(form.pan);
      if (!issue) return pass(`${clean(form.pan)} has the PAN structure.`);
      return { outcome: "fix", internal: `PAN "${form.pan}" fails the format check.`, vendorMessage: `The PAN you entered (${form.pan}) is not valid. ${issue} Please correct it.`, reopenFields: ["pan"] };
    },
  },
  {
    id: "R05", title: "PAN holder type against entity type", stage: "validation",
    deps: { fields: ["pan", "entityType"], docs: [] },
    run({ form }) {
      if (form.country !== "IN") return na("Applies to India only.");
      const pan = clean(form.pan);
      if (panIssue(pan)) return na("PAN format has to pass first.");
      const expected = ENTITY_PAN[form.entityType ?? ""];
      if (!expected || pan[3] === expected) return pass(`4th character ${pan[3]} fits ${form.entityType}.`);
      return {
        outcome: "review", risk: "medium",
        internal: `Claims ${form.entityType}, but the PAN's 4th character ${pan[3]} indicates ${PAN_HOLDER[pan[3]] ?? "another holder type"}.`,
        evidence: { pan, fourth: pan[3], entityType: form.entityType },
      };
    },
  },
  {
    id: "R06", title: "GSTIN structure and check character", stage: "validation",
    deps: { fields: ["gstin"], docs: [] },
    run({ form }) {
      if (form.country !== "IN") return na("Applies to India only.");
      if (!form.gstin) return na("No GSTIN provided (optional).");
      const issue = gstinIssue(form.gstin);
      if (!issue) return pass("GSTIN structure and check character are valid.");
      return { outcome: "fix", internal: `GSTIN "${form.gstin}": ${issue}`, vendorMessage: `There is a problem with your GSTIN (${form.gstin}). ${issue}`, reopenFields: ["gstin"] };
    },
  },
  {
    id: "R07", title: "Tax IDs across form and documents", stage: "cross_checks",
    deps: { fields: ["pan", "gstin", "ein", "vat"], docs: ["tax_doc"] },
    run({ form, docs }) {
      const d = docs.tax_doc;
      if (form.country === "IN" && form.gstin && !gstinIssue(form.gstin) && !panIssue(form.pan ?? "")) {
        const embedded = clean(form.gstin).slice(2, 12);
        if (embedded !== clean(form.pan)) {
          return {
            outcome: "fix",
            internal: `GSTIN embeds PAN ${embedded}, form says ${clean(form.pan)}.`,
            vendorMessage: `The PAN inside your GSTIN (${embedded}) is not the PAN you entered (${clean(form.pan)}). Please check both and correct whichever is wrong.`,
            reopenFields: ["pan", "gstin"],
            evidence: { rows: [{ label: "PAN on form", submitted: clean(form.pan), extracted: embedded, source: "Inside the GSTIN" }] },
          };
        }
      }
      if (usable(d)) {
        const pairs: [string, string | undefined, FieldKey][] = form.country === "IN"
          ? [["pan", form.pan, "pan"], ["gstin", form.gstin, "gstin"]]
          : form.country === "US" ? [["ein", form.ein, "ein"]] : [["vat", form.vat, "vat"]];
        for (const [key, submitted, field] of pairs) {
          const onDoc = val(d, key);
          if (onDoc && submitted && clean(onDoc).replace(/^GB/, "") !== clean(submitted).replace(/^GB/, "")) {
            const label = FIELD_LABELS[field];
            return {
              outcome: "fix",
              internal: `${label} on the tax document (${onDoc}) differs from the form (${submitted}).`,
              vendorMessage: `The ${label} on your tax document (${onDoc}) does not match what you entered (${submitted}). Please correct it, or upload the right document.`,
              reopenFields: [field],
              reopenDocs: ["tax_doc"],
              evidence: { rows: [{ label, submitted, extracted: onDoc, source: "Tax document" }] },
            };
          }
        }
      }
      return pass("Tax IDs agree wherever they appear.");
    },
  },
  {
    id: "R08", title: "GSTIN state against registered state", stage: "cross_checks",
    deps: { fields: ["gstin", "state"], docs: [] },
    run({ form }) {
      if (form.country !== "IN" || !form.gstin || gstinIssue(form.gstin)) return na("No valid GSTIN to compare.");
      const code = clean(form.gstin).slice(0, 2);
      const gstState = GST_STATES[code];
      if (gstState?.toLowerCase() === (form.state ?? "").trim().toLowerCase()) return pass(`State code ${code} is ${gstState}.`);
      return {
        outcome: "review", risk: "low",
        internal: `GSTIN state code ${code} is ${gstState ?? "unknown"}, but the registered state is ${form.state}.`,
        evidence: { code, gstState, state: form.state },
      };
    },
  },
  {
    id: "R09", title: "IFSC format", stage: "validation",
    deps: { fields: ["ifsc"], docs: [] },
    run({ form }) {
      if (form.country !== "IN") return na("Applies to India only.");
      if (!form.ifsc) return na("No IFSC to check.");
      const issue = ifscIssue(form.ifsc);
      if (!issue) return pass(`${clean(form.ifsc)} has the IFSC structure.`);
      return { outcome: "fix", internal: `IFSC "${form.ifsc}" fails the format check.`, vendorMessage: `The IFSC you entered (${form.ifsc}) is not valid. ${issue} You can find it on your cheque.`, reopenFields: ["ifsc"] };
    },
  },
  {
    id: "R10", title: "Name triangulation across form and documents", stage: "cross_checks",
    deps: { fields: ["legalName", "tradeName", "accountHolder"], docs: ALL_DOCS },
    run({ form, docs }) {
      if (!form.legalName) return na("No legal name to compare.");
      const sources: { label: string; kind: DocKind; name: string | null }[] = [
        { label: "Tax document", kind: "tax_doc", name: usable(docs.tax_doc) ? val(docs.tax_doc, "legalName") : null },
        { label: "Incorporation proof", kind: "incorporation", name: usable(docs.incorporation) ? val(docs.incorporation, "legalName") : null },
        { label: "Bank proof", kind: "bank_proof", name: usable(docs.bank_proof) ? val(docs.bank_proof, "holderName") : null },
      ];
      const rows = sources.filter((s) => s.name).map((s) => {
        const score = Math.max(
          nameSimilarity(form.legalName!, s.name!),
          form.tradeName ? nameSimilarity(form.tradeName, s.name!) : 0,
        );
        return { ...s, score, band: nameBand(score) };
      });
      if (!rows.length) return na("No names could be read from the documents.");
      const evidence = {
        form: form.legalName,
        normalised: normaliseName(form.legalName).display,
        names: rows.map((r) => ({ label: r.label, name: r.name, normalised: normaliseName(r.name!).display, score: r.score, band: r.band })),
      };
      // A personal-account style mismatch on the bank proof belongs to R12, so it is not raised twice.
      const mismatch = rows.find((r) => r.band === "mismatch" && r.kind !== "bank_proof");
      if (mismatch) {
        return {
          outcome: "fix",
          internal: `${mismatch.label} shows "${mismatch.name}" (similarity ${mismatch.score.toFixed(2)} against "${form.legalName}").`,
          vendorMessage: `The name on your ${mismatch.label.toLowerCase()} ("${mismatch.name}") does not match your registered business name ("${form.legalName}"). Please upload a copy in the registered name.`,
          reopenDocs: [mismatch.kind],
          evidence,
        };
      }
      const grey = rows.find((r) => r.band === "grey");
      if (grey) {
        return {
          outcome: "review", risk: "medium",
          internal: `"${grey.name}" is close to "${form.legalName}" but may be a different entity (similarity ${grey.score.toFixed(2)}).`,
          recommendedAction: `Request ${grey.kind === "bank_proof" ? "a bank letter" : "a copy"} in the registered legal name.`,
          reopenDocs: [grey.kind],
          evidence,
        };
      }
      if (rows.every((r) => r.band === "match")) {
        const exact = rows.every((r) => r.name!.trim() === form.legalName!.trim());
        return {
          outcome: exact ? "pass" : "note",
          internal: exact ? "Names are identical everywhere." : "Names match after normalising case, punctuation and company suffixes.",
          evidence,
        };
      }
      return pass("Names agree. The bank name is judged separately.", evidence);
    },
  },
  {
    id: "R11", title: "Bank proof against the form", stage: "cross_checks",
    deps: { fields: ["accountNumber", "ifsc", "routing", "sortCode"], docs: ["bank_proof"] },
    run({ form, docs }) {
      const d = docs.bank_proof;
      if (!usable(d)) return na("Bank proof could not be read.");
      const code = form.country === "IN" ? ["ifsc", form.ifsc] : form.country === "US" ? ["routing", form.routing] : ["sortCode", form.sortCode];
      const rows = [
        { label: "Account number", key: "accountNumber" as FieldKey, submitted: form.accountNumber, extracted: val(d, "accountNumber") },
        { label: FIELD_LABELS[code[0] as FieldKey], key: code[0] as FieldKey, submitted: code[1], extracted: val(d, code[0]!) },
      ];
      const bad = rows.filter((r) => r.extracted && r.submitted && clean(r.extracted) !== clean(r.submitted));
      if (!bad.length) return pass("Account details on the bank proof equal the form.", { rows: rows.map((r) => ({ ...r, source: "Bank proof" })) });
      return {
        outcome: "fix",
        internal: bad.map((r) => `${r.label}: form ${r.submitted}, bank proof ${r.extracted}`).join("; "),
        vendorMessage: `The ${list(bad.map((r) => r.label.toLowerCase()))} you entered ${bad.length > 1 ? "do" : "does"} not match your bank document (${bad.map((r) => r.extracted).join(", ")}). Please correct ${bad.length > 1 ? "them" : "it"}, or upload the right document.`,
        reopenFields: bad.map((r) => r.key),
        reopenDocs: ["bank_proof"],
        evidence: { rows: rows.map((r) => ({ ...r, source: "Bank proof" })) },
      };
    },
  },
  {
    id: "R12", title: "Account holder against legal name", stage: "cross_checks",
    deps: { fields: ["accountHolder", "legalName", "tradeName"], docs: ["bank_proof"] },
    run({ form, docs }) {
      const onDoc = usable(docs.bank_proof) ? val(docs.bank_proof, "holderName") : null;
      const legal = form.legalName ?? "";
      if (!legal) return na("No legal name to compare.");
      const score = (n: string) => Math.max(nameSimilarity(legal, n), form.tradeName ? nameSimilarity(form.tradeName, n) : 0);
      const formBad = form.accountHolder && nameBand(score(form.accountHolder)) === "mismatch";
      const docBad = onDoc && nameBand(score(onDoc)) === "mismatch";
      if (!formBad && !docBad) return pass("Account holder matches the legal name.", { holder: onDoc ?? form.accountHolder });
      const shown = docBad ? onDoc! : form.accountHolder!;
      const where = docBad ? "on your bank document" : "you entered";
      return {
        outcome: "fix", risk: "high",
        internal: `Account is held by "${shown}", not "${legal}" (similarity ${score(shown).toFixed(2)}). High risk: possible personal account.`,
        vendorMessage: `The bank account holder name ${where} ("${shown}") does not match your registered business name ("${legal}"). Please upload a bank letter or cheque in the registered name.`,
        reopenFields: formBad ? ["accountHolder"] : [],
        reopenDocs: ["bank_proof"],
        evidence: { rows: [{ label: "Account holder", submitted: legal, extracted: shown, source: docBad ? "Bank proof" : "Form" }] },
      };
    },
  },
  {
    id: "R13", title: "Duplicate tax ID or bank account", stage: "cross_checks",
    deps: { fields: ["pan", "ein", "crn", "accountNumber"], docs: [] },
    run({ master }) {
      if (!master.duplicates.length) return pass("No other vendor uses this tax ID or bank account.");
      const d = master.duplicates[0];
      return {
        outcome: "review", risk: "high",
        internal: `The ${d.on === "tax_id" ? "tax ID" : "bank account"} is already on ${d.vendorName}.`,
        evidence: { duplicates: master.duplicates },
      };
    },
  },
  {
    id: "R14", title: "Bank change on an existing vendor", stage: "cross_checks",
    deps: { fields: ["pan", "ein", "crn", "accountNumber", "ifsc", "routing", "sortCode"], docs: [] },
    run({ master, form }) {
      const c = master.bankChange;
      if (!c) return pass("Not a change to an existing vendor's bank details.");
      return {
        outcome: "review", risk: "high",
        internal: `Same tax ID as ${c.vendor.legalName}, different bank account. Textbook payment-fraud pattern.`,
        recommendedAction: `Verify by calling ${c.vendor.contactName} on ${c.vendor.contactPhone}, the contact already on file.`,
        evidence: {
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
  {
    id: "R15", title: "US and UK identifiers", stage: "validation",
    deps: { fields: ["ein", "routing", "crn", "vat", "sortCode"], docs: [] },
    run({ form }) {
      const issues: { field: FieldKey; msg: string }[] = [];
      if (form.country === "US") {
        if (form.ein && einIssue(form.ein)) issues.push({ field: "ein", msg: einIssue(form.ein)! });
        if (form.routing && routingIssue(form.routing)) issues.push({ field: "routing", msg: routingIssue(form.routing)! });
      } else if (form.country === "UK") {
        if (form.crn && crnIssue(form.crn)) issues.push({ field: "crn", msg: crnIssue(form.crn)! });
        if (form.vat && ukVatIssue(form.vat)) issues.push({ field: "vat", msg: ukVatIssue(form.vat)! });
        if (form.sortCode && sortCodeIssue(form.sortCode)) issues.push({ field: "sortCode", msg: sortCodeIssue(form.sortCode)! });
      } else return na("Applies to the US and UK.");
      if (!issues.length) return pass("Identifier formats and checksums are valid.");
      return {
        outcome: "fix",
        internal: issues.map((i) => `${FIELD_LABELS[i.field]}: ${i.msg}`).join(" "),
        vendorMessage: issues.map((i) => `Your ${FIELD_LABELS[i.field]} needs correcting. ${i.msg}`).join(" "),
        reopenFields: issues.map((i) => i.field),
      };
    },
  },
  {
    id: "R16", title: "Signed W-9 for US vendors", stage: "cross_checks",
    deps: { fields: [], docs: ["tax_doc"] },
    run({ form, docs }) {
      if (form.country !== "US") return na("Applies to the US only.");
      const d = docs.tax_doc;
      if (!usable(d)) return na("Tax document could not be read.");
      if (d!.detectedType === "w8") {
        return {
          outcome: "fix",
          internal: "Claims US status but submitted a W-8.",
          vendorMessage: "US vendors need to provide a W-9, and you uploaded a W-8 form. Please upload a completed W-9.",
          reopenDocs: ["tax_doc"],
        };
      }
      if (val(d, "signaturePresent") !== "true") {
        return {
          outcome: "fix",
          internal: "W-9 is unsigned.",
          vendorMessage: "Your W-9 is not signed. Please sign it and upload it again.",
          reopenDocs: ["tax_doc"],
        };
      }
      return pass("Signed W-9 received.");
    },
  },
  {
    id: "R17", title: "Bank verification", stage: "bank_check",
    deps: { fields: ["accountNumber", "legalName", "ifsc", "routing", "sortCode"], docs: [] },
    run({ form, bank }) {
      if (!bank) return na("Bank check did not run.");
      if (!bank.holderName) {
        return { outcome: "review", risk: "medium", internal: "Mock bank directory has no record of this account.", evidence: { simulated: true } };
      }
      const score = nameSimilarity(form.legalName ?? "", bank.holderName);
      if (nameBand(score) === "match") return pass(`Directory returned "${bank.holderName}".`, { holder: bank.holderName, simulated: true });
      return {
        outcome: "review", risk: "medium",
        internal: `Directory returned "${bank.holderName}" (similarity ${score.toFixed(2)}).`,
        evidence: { holder: bank.holderName, score, simulated: true },
      };
    },
  },
  {
    id: "R18", title: "Sanctions screen", stage: "cross_checks",
    deps: { fields: ["legalName", "tradeName", "signatory"], docs: [] },
    run({ sanctions }) {
      if (!sanctions) return na("Sanctions screen did not run.");
      if (!sanctions.match) return pass(`No match in ${sanctions.source}.`);
      const { name, program, score } = sanctions.match;
      if (score >= 0.92) {
        return {
          outcome: "block", risk: "high",
          internal: `Strong sanctions match: "${name}" (${program}), similarity ${score.toFixed(2)}.`,
          vendorMessage: "We are unable to onboard this business because it matches an entry on a government sanctions list. This decision cannot be corrected by resubmitting.",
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
  R19: "Plain-language corrections",
  R20: "Risk read",
} as Record<RuleId, string>;

export function runRule(rule: Rule, input: RuleInput): Finding {
  return { ruleId: rule.id, title: rule.title, ...rule.run(input) };
}

export function runRules(input: RuleInput, stage: Stage, only?: Set<RuleId>): Finding[] {
  return RULES.filter((r) => r.stage === stage && (!only || only.has(r.id))).map((r) => runRule(r, input));
}

/** R19: a build-time invariant, also asserted at runtime before anything is emailed. */
export function fixInvariantViolation(f: Finding): string | null {
  if (f.outcome !== "fix") return null;
  if (!f.vendorMessage?.trim()) return `${f.ruleId} has no vendor message`;
  if (/\bR\d{2}\b|[{}]/.test(f.vendorMessage)) return `${f.ruleId} leaks a rule ID or JSON`;
  if (!f.reopenFields?.length && !f.reopenDocs?.length) return `${f.ruleId} names nothing to reopen`;
  return null;
}

/** Which rules a linked resubmission must re-run, given what the vendor actually changed. */
export function affectedRules(fields: FieldKey[], docs: DocKind[]): Set<RuleId> {
  const out = new Set<RuleId>();
  for (const r of RULES) {
    if (r.deps.fields.some((f) => fields.includes(f)) || r.deps.docs.some((d) => docs.includes(d))) out.add(r.id);
  }
  return out;
}

export function masterSignals(form: VendorForm, vendors: MasterVendor[]): MasterSignals {
  const taxId = clean(form.country === "US" ? form.ein : form.country === "UK" ? form.crn : form.pan);
  const account = clean(form.accountNumber);
  const out: MasterSignals = { duplicates: [], bankChange: null };
  for (const v of vendors) {
    const sameTax = !!taxId && clean(v.taxId) === taxId;
    const sameAccount = !!account && clean(v.accountNumber) === account;
    if (sameTax && account && !sameAccount) {
      out.bankChange = {
        vendor: v,
        next: {
          accountNumber: form.accountNumber ?? "",
          bankCode: (form.country === "US" ? form.routing : form.country === "UK" ? form.sortCode : form.ifsc) ?? "",
          bankName: form.bankName ?? "",
        },
      };
    } else if (!sameTax && sameAccount) {
      out.duplicates.push({ vendorName: v.legalName, on: "bank_account" });
    } else if (sameTax && sameAccount && nameBand(nameSimilarity(v.legalName, form.legalName ?? "")) !== "match") {
      out.duplicates.push({ vendorName: v.legalName, on: "tax_id" });
    }
  }
  return out;
}

export { COUNTRIES };
