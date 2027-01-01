// Syllabus document ingestion (Stage 1, syllabus import v1).
//
// Text-layer first, per the build plan: most university syllabi are
// born-digital PDFs with a real text layer, and text extraction is
// cheaper and far more accurate than vision OCR for dense deadline
// tables. Scanned/image-only PDFs are DETECTED here (thin text layer)
// and refused with a plain explanation — the route tells the user to
// upload photos of the pages instead, which ride the existing vision
// path. Rendering PDF pages to images server-side is deferred to v1.1
// (heavy native dependency), not silently faked.

export const SYLLABUS_MAX_PDF_BYTES = 10 * 1024 * 1024;
export const SYLLABUS_MAX_DOCX_BYTES = 10 * 1024 * 1024;
export const SYLLABUS_MAX_PAGES = 40;
/** Below this average the "text layer" is a scan's OCR dust, not text. */
export const SYLLABUS_SCANNED_CHARS_PER_PAGE = 100;
/** One extraction call per course: the text fed to the model is capped
 * so a single import's provider cost stays bounded (plan §7). */
export const SYLLABUS_MAX_TEXT_CHARS = 48_000;

export type PdfTextAssessment = {
  /** Pages in the document (before the page cap). */
  pageCount: number;
  /** Pages actually read (page cap applied). */
  extractedPages: number;
  totalChars: number;
  charsPerPage: number;
  /** True when the text layer is too thin to be a real text layer. */
  scanned: boolean;
  /** True when the page cap cut the document short. */
  truncated: boolean;
};

export function assessPdfText(pages: string[], maxPages = SYLLABUS_MAX_PAGES): PdfTextAssessment {
  const extracted = pages.slice(0, Math.max(1, maxPages));
  const totalChars = extracted.reduce((sum, page) => sum + page.trim().length, 0);
  const charsPerPage = extracted.length ? totalChars / extracted.length : 0;
  return {
    pageCount: pages.length,
    extractedPages: extracted.length,
    totalChars,
    charsPerPage,
    scanned: extracted.length === 0 || charsPerPage < SYLLABUS_SCANNED_CHARS_PER_PAGE,
    truncated: pages.length > extracted.length,
  };
}

/** Collapse extraction noise (repeated blank lines, trailing spaces)
 * without touching wording — the model reads what the document says. */
export function cleanDocumentText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function capDocumentText(text: string, maxChars = SYLLABUS_MAX_TEXT_CHARS): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false };
  return { text: text.slice(0, maxChars), truncated: true };
}

export function isPdfBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 5
    && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d; // %PDF-
}

/** .docx is a zip container: PK\x03\x04. (Legacy .doc is not accepted.) */
export function isDocxBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 4
    && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
}

export async function extractPdfPages(bytes: Uint8Array): Promise<string[]> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const { text } = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(text) ? text : [String(text ?? "")];
  return pages.map((page) => cleanDocumentText(page));
}

export async function extractPdfText(bytes: Uint8Array): Promise<{ pages: string[] } & PdfTextAssessment> {
  const pages = await extractPdfPages(bytes);
  return { pages, ...assessPdfText(pages) };
}

export async function extractDocxText(bytes: Uint8Array): Promise<string> {
  const mammoth = await import("mammoth");
  const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
  return cleanDocumentText(result.value ?? "");
}
