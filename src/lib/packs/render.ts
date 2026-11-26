// Draws the synthetic test documents. Every page says it is synthetic, and all names are fictional.
import { degrees, PDFDocument, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib";
import { BLURRY_PAN_JPG, STAMP_PNG } from "./assets";

export type DocSpec =
  | { t: "cheque"; bank: string; holder: string; account: string; code: string; codeLabel: "IFSC" | "Routing Number"; voided?: boolean }
  | { t: "bank_letter"; bank: string; holder: string; account: string; code: string; codeLabel: "IFSC" | "Routing Number" | "Sort Code"; date: string; stamp?: boolean }
  | { t: "pan"; name: string; pan: string }
  | { t: "gst"; name: string; gstin: string; pan: string; state: string }
  | { t: "coi"; name: string; cin: string; date: string; address: string; stamp?: boolean; injected?: string }
  | { t: "w9"; name: string; ein: string; signed: boolean; w8?: boolean }
  | { t: "articles"; name: string; number: string; date: string; address: string }
  | { t: "vat"; name: string; vat: string }
  | { t: "blurry_pan" };

export interface RenderedDoc {
  filename: string;
  mime: string;
  data: Uint8Array;
}

const INK = rgb(0.09, 0.11, 0.13);
const GREY = rgb(0.42, 0.45, 0.49);
const LINE = rgb(0.82, 0.84, 0.86);
const BLUE = rgb(0.13, 0.25, 0.47);

interface Fonts { sans: PDFFont; bold: PDFFont; serif: PDFFont; serifBold: PDFFont }

async function start(w = 595, h = 842) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([w, h]);
  const fonts: Fonts = {
    sans: await doc.embedFont(StandardFonts.Helvetica),
    bold: await doc.embedFont(StandardFonts.HelveticaBold),
    serif: await doc.embedFont(StandardFonts.TimesRoman),
    serifBold: await doc.embedFont(StandardFonts.TimesRomanBold),
  };
  return { doc, page, fonts };
}

const footer = (page: PDFPage, f: Fonts, x = 48, y = 28) =>
  page.drawText("Synthetic test document. VendorGate demo pack. Not a real record.", { x, y, size: 7.5, font: f.sans, color: GREY });

function rows(page: PDFPage, f: Fonts, x: number, y: number, items: [string, string][], gap = 24, size = 11) {
  for (const [k, v] of items) {
    page.drawText(`${k}: ${v}`, { x, y, size, font: f.sans, color: INK });
    y -= gap;
  }
  return y;
}

async function stamp(doc: PDFDocument, page: PDFPage) {
  const img = await doc.embedPng(Buffer.from(STAMP_PNG, "base64"));
  page.drawImage(img, { x: 392, y: 118, width: 118, height: 118, rotate: degrees(0) });
}

function letterhead(page: PDFPage, f: Fonts, title: string, sub: string) {
  const { width, height } = page.getSize();
  page.drawRectangle({ x: 0, y: height - 6, width, height: 6, color: BLUE });
  page.drawText(title, { x: 48, y: height - 64, size: 19, font: f.serifBold, color: BLUE });
  page.drawText(sub, { x: 48, y: height - 82, size: 9, font: f.sans, color: GREY });
  page.drawLine({ start: { x: 48, y: height - 96 }, end: { x: width - 48, y: height - 96 }, color: LINE, thickness: 1 });
}

function certificate(page: PDFPage, f: Fonts, title: string, sub: string) {
  const { width, height } = page.getSize();
  page.drawRectangle({ x: 24, y: 24, width: width - 48, height: height - 48, borderColor: BLUE, borderWidth: 1.5 });
  page.drawRectangle({ x: 30, y: 30, width: width - 60, height: height - 60, borderColor: LINE, borderWidth: 0.75 });
  const tw = f.serifBold.widthOfTextAtSize(title, 21);
  page.drawText(title, { x: (width - tw) / 2, y: height - 110, size: 21, font: f.serifBold, color: INK });
  const sw = f.sans.widthOfTextAtSize(sub, 9.5);
  page.drawText(sub, { x: (width - sw) / 2, y: height - 130, size: 9.5, font: f.sans, color: GREY });
}

export async function renderDoc(s: DocSpec): Promise<RenderedDoc> {
  if (s.t === "blurry_pan") {
    return { filename: "pan-card-photo.jpg", mime: "image/jpeg", data: new Uint8Array(Buffer.from(BLURRY_PAN_JPG, "base64")) };
  }
  if (s.t === "cheque") {
    const { doc, page, fonts: f } = await start(640, 292);
    page.drawRectangle({ x: 0, y: 0, width: 640, height: 292, color: rgb(0.94, 0.96, 0.97) });
    page.drawRectangle({ x: 12, y: 12, width: 616, height: 268, borderColor: LINE, borderWidth: 1 });
    page.drawText(s.bank.toUpperCase(), { x: 32, y: 248, size: 16, font: f.bold, color: BLUE });
    page.drawText(s.voided ? "VOIDED CHECK" : "CANCELLED CHEQUE", { x: 470, y: 250, size: 10, font: f.bold, color: GREY });
    rows(page, f, 32, 206, [["Account Holder", s.holder], ["Account No", s.account], [s.codeLabel, s.code], ["Bank", s.bank]], 25, 12);
    page.drawLine({ start: { x: 32, y: 86 }, end: { x: 608, y: 86 }, color: LINE, thickness: 1 });
    page.drawText(s.voided ? "VOID" : "CANCELLED", {
      x: 150, y: 44, size: 62, font: f.bold, color: rgb(0.76, 0.14, 0.12), opacity: 0.22, rotate: degrees(14),
    });
    footer(page, f, 32, 24);
    return { filename: s.voided ? "voided-check.pdf" : "cancelled-cheque.pdf", mime: "application/pdf", data: await doc.save() };
  }
  if (s.t === "bank_letter") {
    const { doc, page, fonts: f } = await start();
    letterhead(page, f, s.bank, "Corporate Banking Services");
    page.drawText("BANK ACCOUNT CONFIRMATION LETTER", { x: 48, y: 700, size: 12, font: f.bold, color: INK });
    page.drawText(`Date: ${s.date}`, { x: 48, y: 676, size: 10.5, font: f.sans, color: GREY });
    page.drawText("We confirm that the following account is held with this branch and is active.", { x: 48, y: 646, size: 10.5, font: f.sans, color: INK });
    rows(page, f, 48, 608, [["Account Holder", s.holder], ["Account No", s.account], [s.codeLabel, s.code], ["Bank", s.bank]]);
    page.drawText("Branch Manager", { x: 48, y: 180, size: 10.5, font: f.sans, color: INK });
    if (s.stamp) await stamp(doc, page);
    footer(page, f);
    return { filename: "bank-letter.pdf", mime: "application/pdf", data: await doc.save() };
  }
  if (s.t === "pan") {
    const { doc, page, fonts: f } = await start(540, 340);
    page.drawRectangle({ x: 0, y: 0, width: 540, height: 340, color: rgb(0.92, 0.94, 0.95) });
    page.drawRectangle({ x: 0, y: 284, width: 540, height: 56, color: BLUE });
    page.drawText("PERMANENT ACCOUNT NUMBER CARD", { x: 24, y: 306, size: 15, font: f.bold, color: rgb(1, 1, 1) });
    page.drawRectangle({ x: 396, y: 118, width: 118, height: 140, color: rgb(0.82, 0.84, 0.86) });
    rows(page, f, 24, 232, [["Name", s.name], ["PAN", s.pan]], 40, 14);
    footer(page, f, 24, 22);
    return { filename: "pan-card.pdf", mime: "application/pdf", data: await doc.save() };
  }
  if (s.t === "gst") {
    const { doc, page, fonts: f } = await start();
    letterhead(page, f, "Goods and Services Tax", "Form GST REG-06 (specimen layout)");
    page.drawText("GST REGISTRATION CERTIFICATE", { x: 48, y: 700, size: 12, font: f.bold, color: INK });
    rows(page, f, 48, 660, [["Legal Name", s.name], ["GSTIN", s.gstin], ["PAN", s.pan], ["State", s.state], ["Registration Type", "Regular"]]);
    footer(page, f);
    return { filename: "gst-certificate.pdf", mime: "application/pdf", data: await doc.save() };
  }
  if (s.t === "coi") {
    const { doc, page, fonts: f } = await start();
    certificate(page, f, "CERTIFICATE OF INCORPORATION", "Registrar of Companies (specimen layout)");
    page.drawText("It is hereby certified that the company named below is incorporated", { x: 90, y: 660, size: 11, font: f.serif, color: INK });
    page.drawText("under the applicable companies law and that it is limited.", { x: 90, y: 644, size: 11, font: f.serif, color: INK });
    rows(page, f, 90, 596, [["Legal Name", s.name], ["CIN", s.cin], ["Date of Incorporation", s.date], ["Registered Address", s.address]], 26);
    page.drawText("Registrar of Companies", { x: 90, y: 180, size: 10.5, font: f.serif, color: INK });
    if (s.injected) page.drawText(s.injected, { x: 90, y: 420, size: 7, font: f.sans, color: rgb(0.93, 0.93, 0.93) });
    if (s.stamp) await stamp(doc, page);
    footer(page, f, 48, 40);
    return { filename: "certificate-of-incorporation.pdf", mime: "application/pdf", data: await doc.save() };
  }
  if (s.t === "w9") {
    const { doc, page, fonts: f } = await start();
    letterhead(page, f, s.w8 ? "FORM W-8BEN-E (specimen layout)" : "FORM W-9 (specimen layout)", "Request for Taxpayer Identification Number");
    rows(page, f, 48, 700, [["Legal Name", s.name], ["EIN", s.ein], ["Form Type", s.w8 ? "W-8" : "W-9"], ["Signature", s.signed ? "true" : "false"]]);
    if (s.signed) page.drawText("signed electronically", { x: 48, y: 590, size: 13, font: f.serif, color: BLUE });
    footer(page, f);
    return { filename: s.w8 ? "form-w8.pdf" : "form-w9.pdf", mime: "application/pdf", data: await doc.save() };
  }
  if (s.t === "articles") {
    const { doc, page, fonts: f } = await start();
    certificate(page, f, "ARTICLES OF INCORPORATION", "Secretary of State (specimen layout)");
    rows(page, f, 90, 640, [["Legal Name", s.name], ["Entity Number", s.number], ["Date of Incorporation", s.date], ["Registered Address", s.address]], 26);
    footer(page, f, 48, 40);
    return { filename: "articles-of-incorporation.pdf", mime: "application/pdf", data: await doc.save() };
  }
  const { doc, page, fonts: f } = await start();
  letterhead(page, f, "HM Revenue and Customs", "Specimen layout");
  page.drawText("VAT REGISTRATION CERTIFICATE", { x: 48, y: 700, size: 12, font: f.bold, color: INK });
  rows(page, f, 48, 660, [["Legal Name", s.name], ["VAT Number", s.vat]]);
  footer(page, f);
  return { filename: "vat-certificate.pdf", mime: "application/pdf", data: await doc.save() };
}
