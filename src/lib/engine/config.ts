import type { Country, DocKind, FieldKey, VendorForm } from "../types";

export const FIELD_LABELS: Record<FieldKey, string> = {
  country: "Country",
  legalName: "Legal business name",
  tradeName: "Trade name",
  entityType: "Entity type",
  address: "Registered address",
  state: "State",
  pan: "PAN",
  gstin: "GSTIN",
  ein: "EIN",
  crn: "Company number",
  vat: "VAT number",
  signatory: "Authorized signatory",
  contactName: "Contact name",
  contactEmail: "Contact email",
  accountHolder: "Account holder name",
  accountNumber: "Account number",
  ifsc: "IFSC",
  bankName: "Bank name",
  routing: "Routing number",
  sortCode: "Sort code",
};

export const COUNTRIES: Record<Country, { label: string; entities: string[]; companyEntities: string[]; stateLabel: string }> = {
  IN: {
    label: "India",
    entities: ["Pvt Ltd", "LLP", "Partnership", "Proprietorship"],
    companyEntities: ["Pvt Ltd", "LLP"],
    stateLabel: "State",
  },
  US: {
    label: "United States",
    entities: ["C-corp", "S-corp", "LLC", "Sole proprietor"],
    companyEntities: ["C-corp", "S-corp"],
    stateLabel: "State",
  },
  UK: {
    label: "United Kingdom",
    entities: ["Ltd", "LLP", "Partnership", "Sole trader"],
    companyEntities: ["Ltd", "LLP"],
    stateLabel: "County",
  },
};

export const DOC_LABELS: Record<DocKind, string> = {
  bank_proof: "Bank proof",
  tax_doc: "Tax document",
  incorporation: "Incorporation proof",
};

export function docHint(kind: DocKind, country: Country | undefined): string {
  const hints: Record<Country, Record<DocKind, string>> = {
    IN: {
      bank_proof: "Cancelled cheque or bank letter",
      tax_doc: "PAN card or GST certificate",
      incorporation: "Certificate of incorporation",
    },
    US: {
      bank_proof: "Voided check or bank letter",
      tax_doc: "Signed W-9, or a W-8 if you are not a US entity",
      incorporation: "Articles of incorporation or state registration",
    },
    UK: {
      bank_proof: "Bank letter or paying-in slip",
      tax_doc: "VAT registration certificate",
      incorporation: "Certificate of incorporation",
    },
  };
  return hints[country ?? "IN"][kind];
}

export function requiredFields(country: Country | undefined): FieldKey[] {
  const base: FieldKey[] = [
    "country", "legalName", "entityType", "address", "state", "signatory",
    "contactName", "contactEmail", "accountHolder", "accountNumber",
  ];
  if (country === "US") return [...base, "ein", "routing"];
  if (country === "UK") return [...base, "crn", "sortCode"];
  return [...base, "pan", "ifsc", "bankName"];
}

export function requiredDocs(form: VendorForm): DocKind[] {
  const docs: DocKind[] = ["bank_proof", "tax_doc"];
  const c = form.country ? COUNTRIES[form.country] : null;
  if (c && form.entityType && c.companyEntities.includes(form.entityType)) docs.push("incorporation");
  return docs;
}

export const STEPS = [
  { id: "company", label: "Company", long: "Company details" },
  { id: "tax", label: "Tax", long: "Tax details" },
  { id: "bank", label: "Bank", long: "Bank details" },
  { id: "documents", label: "Documents", long: "Documents" },
  { id: "review", label: "Review", long: "Review and submit" },
] as const;

export function fieldApplies(key: FieldKey, country: Country | undefined): boolean {
  const c = country ?? "IN";
  if (key === "pan" || key === "gstin" || key === "ifsc") return c === "IN";
  if (key === "ein" || key === "routing") return c === "US";
  if (key === "crn" || key === "vat" || key === "sortCode") return c === "UK";
  if (key === "bankName") return c === "IN";
  return true;
}

export const REVIEW_GROUPS: { title: string; fields: FieldKey[] }[] = [
  { title: "Company", fields: ["country", "legalName", "tradeName", "entityType", "address", "state", "signatory", "contactName", "contactEmail"] },
  { title: "Tax", fields: ["pan", "gstin", "ein", "crn", "vat"] },
  { title: "Bank", fields: ["accountHolder", "accountNumber", "ifsc", "bankName", "routing", "sortCode"] },
];

/** GST state codes. The first two characters of a GSTIN must agree with the registered state. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh",
  "05": "Uttarakhand", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
  "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur",
  "15": "Mizoram", "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal",
  "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh", "24": "Gujarat",
  "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "32": "Kerala", "33": "Tamil Nadu",
  "34": "Puducherry", "36": "Telangana", "37": "Andhra Pradesh",
};
export const INDIAN_STATES = Object.values(GST_STATES).sort();

export const PAN_HOLDER: Record<string, string> = {
  C: "a company", P: "an individual", F: "a firm or LLP", H: "a Hindu undivided family",
  A: "an association of persons", T: "a trust",
};
export const ENTITY_PAN: Record<string, string> = {
  "Pvt Ltd": "C", LLP: "F", Partnership: "F", Proprietorship: "P",
};

export const FREE_EMAIL_DOMAINS = [
  "gmail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "proton.me", "rediffmail.com", "icloud.com",
];

export const CONFIDENCE_THRESHOLD = 0.7;
export const RISK_THRESHOLD = 0.6;
export const NAME_MATCH = 0.9;
export const NAME_GREY = 0.75;
export const TOKEN_TTL_DAYS = 7;
export const RATE_LIMIT_MINUTES = 10;
export const ABANDON_MINUTES = 30;
