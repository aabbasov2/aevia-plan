import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assessPdfText,
  capDocumentText,
  cleanDocumentText,
  extractPdfText,
  isDocxBytes,
  isPdfBytes,
  SYLLABUS_MAX_PAGES,
} from "./syllabus-ingest.ts";

// Minimal valid PDF builder (uncompressed text stream, Helvetica) so the
// ingestion tests exercise the real pdfjs parser, not a mock.
function buildPdf(pageTexts: string[]): Uint8Array {
  const objects: string[] = [];
  const pageIds: number[] = [];
  const fontId = 3 + pageTexts.length * 2;
  let nextId = 3;
  const contents: Array<{ page: number; stream: number }> = [];
  for (const text of pageTexts) {
    const pageId = nextId++;
    const streamId = nextId++;
    pageIds.push(pageId);
    contents.push({ page: pageId, stream: streamId });
    const lines = text.match(/.{1,78}(?:\s|$)/g)?.map((line) => line.trim()).filter(Boolean) ?? [text];
    const stream = lines
      .map((line, index) => `BT /F1 12 Tf 50 ${750 - index * 16} Td (${line.replace(/([()\\])/g, "\\$1")}) Tj ET`)
      .join("\n");
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${streamId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>`;
    objects[streamId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  }
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  objects[fontId] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (let i = 1; i < objects.length; i++) {
    if (!objects[i]) continue;
    offsets[i] = pdf.length;
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = pdf.length;
  const size = objects.length;
  pdf += `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++) pdf += `${String(offsets[i] ?? 0).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

const DENSE_PAGE = "CS101 Introduction to Computer Science. Week 1: Introduction and course overview. Week 2: Data structures basics. Assignment 1 due Friday of week 3. Midterm exam in week 8. Readings: chapters 1-3 of the course textbook.";

describe("syllabus ingestion — magic bytes", () => {
  it("recognises PDF and docx(zip) headers, rejects others", () => {
    assert.equal(isPdfBytes(new TextEncoder().encode("%PDF-1.7 rest")), true);
    assert.equal(isPdfBytes(new TextEncoder().encode("not a pdf")), false);
    assert.equal(isDocxBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14])), true);
    assert.equal(isDocxBytes(new Uint8Array([0x50, 0x4b, 0x05, 0x06])), false);
    assert.equal(isDocxBytes(new TextEncoder().encode("%PDF-1.7")), false);
  });
});

describe("syllabus ingestion — assessment", () => {
  it("flags a thin text layer as scanned", () => {
    const result = assessPdfText(["", "  ", "x"]);
    assert.equal(result.scanned, true);
    assert.equal(result.pageCount, 3);
  });
  it("accepts a dense text layer", () => {
    const result = assessPdfText([DENSE_PAGE, DENSE_PAGE]);
    assert.equal(result.scanned, false);
    assert.equal(result.charsPerPage, DENSE_PAGE.trim().length);
  });
  it("applies the page cap and reports truncation", () => {
    const pages = Array.from({ length: SYLLABUS_MAX_PAGES + 5 }, () => DENSE_PAGE);
    const result = assessPdfText(pages);
    assert.equal(result.extractedPages, SYLLABUS_MAX_PAGES);
    assert.equal(result.truncated, true);
    assert.equal(result.pageCount, SYLLABUS_MAX_PAGES + 5);
  });
  it("cleans and caps document text", () => {
    assert.equal(cleanDocumentText("a  \n\n\n\nb\r\nc"), "a\n\nb\nc");
    const capped = capDocumentText("x".repeat(100), 40);
    assert.equal(capped.text.length, 40);
    assert.equal(capped.truncated, true);
    assert.equal(capDocumentText("short", 40).truncated, false);
  });
});

describe("syllabus ingestion — real PDF parsing (unpdf/pdfjs)", () => {
  it("extracts the text layer of a born-digital PDF", async () => {
    const result = await extractPdfText(buildPdf([DENSE_PAGE]));
    assert.equal(result.pageCount, 1);
    assert.equal(result.scanned, false);
    assert.match(result.pages[0], /CS101 Introduction/);
    assert.match(result.pages[0], /Midterm exam in week 8/);
  });
  it("detects a scanned PDF (pages with no text layer)", async () => {
    const result = await extractPdfText(buildPdf(["", ""]));
    assert.equal(result.pageCount, 2);
    assert.equal(result.scanned, true);
    assert.equal(result.totalChars, 0);
  });
  it("reads every page of a multi-page PDF", async () => {
    const result = await extractPdfText(buildPdf([DENSE_PAGE, DENSE_PAGE, DENSE_PAGE]));
    assert.equal(result.pageCount, 3);
    assert.equal(result.extractedPages, 3);
    assert.equal(result.scanned, false);
  });
});
