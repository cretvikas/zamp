import type { DocKind } from "../types";

// Vercel rejects request bodies over 4.5 MB.
export const MAX_UPLOAD = 4 * 1024 * 1024;
export const UPLOAD_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];
export const validDocKind = (k: string): k is DocKind => k === "bank_proof" || k === "tax_doc" || k === "incorporation";
