export type Country = "IN" | "US" | "UK";
export type DocKind = "bank_proof" | "tax_doc" | "incorporation";
export type Outcome = "pass" | "note" | "fix" | "review" | "block" | "na";
export type Risk = "low" | "medium" | "high";
export type SubmissionStatus = "draft" | "processing" | "approved" | "pending" | "rejected";
export type Owner = "vendor" | "internal" | "both" | null;
export type StageState = "queued" | "running" | "passed" | "warning" | "failed";
export type FlagVerdict = "open" | "confirmed" | "dismissed";

export type RuleId =
  | "C01" | "C02" | "C03" | "C04" | "C05" | "C06" | "C07" | "C08" | "C09" | "C10" | "C11" | "C12";

export interface VendorForm {
  country?: Country;
  legalName?: string;
  tradeName?: string;
  entityType?: string;
  address?: string;
  state?: string;
  pan?: string;
  gstin?: string;
  ein?: string;
  crn?: string;
  vat?: string;
  signatory?: string;
  contactName?: string;
  contactEmail?: string;
  accountHolder?: string;
  accountNumber?: string;
  ifsc?: string;
  bankName?: string;
  routing?: string;
  sortCode?: string;
}
export type FieldKey = keyof VendorForm;

export interface ExtractedField {
  value: string | null;
  confidence: number;
}

export type DetectedType =
  | "cancelled_cheque" | "bank_letter" | "pan_card" | "gst_certificate" | "w9" | "w8"
  | "vat_certificate" | "certificate_of_incorporation" | "articles" | "unknown";

export interface Extraction {
  docKind: DocKind;
  detectedType: DetectedType;
  legible: boolean;
  confidence: number;
  fields: Record<string, ExtractedField>;
  engine: string;
  simulated: boolean;
  note?: string;
}

export interface Finding {
  ruleId: RuleId;
  title: string;
  outcome: Outcome;
  risk?: Risk;
  /** One-line reason for the admin. Never shown to a vendor. */
  internal: string;
  /** Plain-language message. The only text the email composer may read. */
  vendorMessage?: string;
  reopenFields?: FieldKey[];
  reopenDocs?: DocKind[];
  evidence?: Record<string, unknown>;
  recommendedAction?: string;
  /** True when this result was kept from the previous attempt on a linked resubmission. */
  carried?: boolean;
}

export interface MasterVendor {
  id: string;
  legalName: string;
  country: Country;
  taxId: string;
  accountNumber: string;
  bankCode: string;
  bankName: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
}

export interface MasterSignals {
  /** Same bank account or tax ID on a different vendor. */
  duplicates: { vendorName: string; on: "tax_id" | "bank_account" }[];
  /** Same tax ID as an existing vendor with a different bank account. */
  bankChange: {
    vendor: MasterVendor;
    next: { accountNumber: string; bankCode: string; bankName: string };
  } | null;
}

export interface BlockHit {
  on: "email" | "tax_id" | "bank_account";
  /** Reference of the submission that put it on the list. */
  ref: string | null;
  reason: string;
}

export interface SanctionsResult {
  query: string;
  match: { name: string; program: string; score: number } | null;
  source: string;
}

export interface EvidenceCrop {
  doc: DocKind;
  /** Fractions of the page, top-left origin. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RiskReason {
  signal: string;
  evidence_ref: string;
  confidence: number;
  crops?: EvidenceCrop[];
}

export interface RiskAssessment {
  flag: boolean;
  score: number;
  categories: string[];
  reasons: RiskReason[];
  model: string;
  promptVersion: string;
  simulated: boolean;
  error?: string;
  /** Why a score at or above the threshold did not hold the vendor. */
  note?: string;
}

export interface Decision {
  status: "approved" | "pending" | "rejected";
  owner: Owner;
  summary: string;
  highRisk: boolean;
  blocks: Finding[];
  reviews: Finding[];
  fixes: Finding[];
  notes: Finding[];
}
