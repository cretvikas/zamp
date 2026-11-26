export type StageId =
  | "intake" | "extraction" | "validation" | "cross_checks" | "bank_check" | "risk" | "decision" | "communication";

export const STAGES: { id: StageId; n: number; title: string; blurb: string; vendorTitle: string; engine: "rules" | "model" | "mock" | "system" }[] = [
  { id: "intake", n: 1, title: "Intake", blurb: "Required fields and documents", vendorTitle: "Details received", engine: "rules" },
  { id: "extraction", n: 2, title: "Extraction", blurb: "Each document read into JSON, with confidences", vendorTitle: "Reading your documents", engine: "model" },
  { id: "validation", n: 3, title: "Field validation", blurb: "PAN, GSTIN, IFSC, EIN and ABA checksums", vendorTitle: "Checking your details", engine: "rules" },
  { id: "cross_checks", n: 4, title: "Cross-checks", blurb: "Name triangulation, form against documents, duplicates", vendorTitle: "Cross-checking your documents", engine: "rules" },
  { id: "bank_check", n: 5, title: "Bank check", blurb: "Penny-drop returns the account holder name", vendorTitle: "Verifying your bank account", engine: "mock" },
  { id: "risk", n: 6, title: "Risk read", blurb: "Suspicion flag on a clean submission, escalate only", vendorTitle: "Final checks", engine: "model" },
  { id: "decision", n: 7, title: "Decision", blurb: "Rules only", vendorTitle: "Making a decision", engine: "rules" },
  { id: "communication", n: 8, title: "Communication", blurb: "The owner of the Pending decides what goes out", vendorTitle: "Letting you know", engine: "system" },
];
