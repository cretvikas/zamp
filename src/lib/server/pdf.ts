import { createHash } from "node:crypto";
import { decodePDFRawStream, PDFDict, PDFDocument, PDFName, PDFRawStream, PDFRef } from "pdf-lib";
import { getDocumentProxy } from "unpdf";
import type { EvidenceCrop } from "../types";

/** One line per text run, which is what the local reader and the risk read's data block need. */
export async function pdfText(buf: Uint8Array): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(buf));
  const out: string[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    for (const item of content.items) if ("str" in item && item.str.trim()) out.push(item.str.trim());
  }
  return out.join("\n");
}

export interface PlacedImage {
  hash: string;
  crop: Omit<EvidenceCrop, "doc">;
}

/**
 * Finds images placed on the first page, fingerprinted by their bytes, with their position.
 * Two documents carrying the same fingerprint at the same spot is the reused-stamp signal.
 */
export async function placedImages(buf: Uint8Array): Promise<PlacedImage[]> {
  try {
    const doc = await PDFDocument.load(buf, { ignoreEncryption: true, updateMetadata: false });
    const page = doc.getPage(0);
    const { width, height } = page.getSize();
    const resources = page.node.Resources();
    const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    if (!xobjects) return [];
    const contents = page.node.Contents();
    const streams = contents && "asArray" in contents ? contents.asArray() : contents ? [contents] : [];
    let ops = "";
    for (const s of streams) {
      const stream = s instanceof PDFRef ? doc.context.lookup(s) : s;
      if (stream instanceof PDFRawStream) ops += Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1") + "\n";
    }
    const placed: PlacedImage[] = [];
    // Each image is preceded by a stack of cm operators (translate, rotate, scale, skew), so compose them.
    const cm = /(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+cm/g;
    for (const block of ops.matchAll(/\bq\b((?:(?!\bQ\b)[\s\S])*?)\/(\S+)\s+Do/g)) {
      let ctm = [1, 0, 0, 1, 0, 0];
      for (const m of block[1].matchAll(cm)) {
        const [a, b, c, d, e, f] = m.slice(1, 7).map(Number);
        const [A, B, C, D, E, F] = ctm;
        ctm = [a * A + b * C, a * B + b * D, c * A + d * C, c * B + d * D, e * A + f * C + E, e * B + f * D + F];
      }
      const ref = xobjects.get(PDFName.of(block[2]));
      const obj = ref instanceof PDFRef ? doc.context.lookup(ref) : ref;
      if (!(obj instanceof PDFRawStream)) continue;
      const [w, , , h, x, y] = ctm;
      placed.push({
        hash: createHash("sha256").update(obj.contents).digest("hex").slice(0, 16),
        crop: { x: x / width, y: 1 - (y + h) / height, w: w / width, h: h / height },
      });
    }
    return placed;
  } catch {
    return [];
  }
}
