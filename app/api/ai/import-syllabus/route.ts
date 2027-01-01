import { NextResponse } from "next/server";
import { requireAiUser } from "@/lib/api-guard";
import { normalizeImportExcluded, normalizeSyllabus, resolveToday, type CourseSyllabus } from "@/lib/ai-parse";
import { reserveImportCall } from "@/lib/ai-quota";
import { bodyTooLarge } from "@/lib/ai-request";
import { generateAiContent } from "@/lib/ai-provider";
import {
  capDocumentText,
  cleanDocumentText,
  extractDocxText,
  extractPdfText,
  isDocxBytes,
  isPdfBytes,
  SYLLABUS_MAX_DOCX_BYTES,
  SYLLABUS_MAX_PDF_BYTES,
} from "@/lib/syllabus-ingest";

export const maxDuration = 120;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MAX_BODY_BYTES = 16 * 1024 * 1024;

const INSTRUCTIONS = [
  "Act as a careful syllabus reader. Return JSON only: an object with a courses array and an excluded array. Accuracy matters more than returning many items — a wrong exam date is worse than a missing one.",
  "Each course object: course {name, code, institution, instructor, credits, confidence}, semesterStart and semesterEnd (YYYY-MM-DD only when printed in the document, otherwise null), sessions, weeks, deadlines, exams, confidence, and excluded items may also appear per course.",
  "sessions: every recurring class meeting printed in the document — weekday (full English weekday name), startTime and endTime (24-hour HH:mm), location, kind (lecture, seminar, lab, or other), weeks (array of 1-based week numbers when the document limits the session to specific weeks, otherwise omit), confidence (0-1).",
  "weeks: every teaching week listed — week (1-based number), topic (as printed), readings (array of strings, as printed), confidence (0-1).",
  "deadlines: every assignment, quiz, project or report due date — title, kind (assignment, quiz, project, report, or other), date (YYYY-MM-DD only when an absolute date is printed, otherwise null), week (1-based number when only a week is printed, otherwise null), time (HH:mm when printed), weightPercent (when printed), durationMinutes (only when the document states an expected effort), confidence (0-1), fieldConfidence {date: 0-1 — your certainty for the date specifically}.",
  "exams: every exam or test sitting — title, date or week (same rules as deadlines), time, location, confidence, fieldConfidence {date}.",
  "Do NOT calculate ISO dates from week numbers, relative phrases ('in three weeks'), or your own knowledge. Return what is printed: an absolute date if printed, else the week number, else both null. Aevia resolves week numbers against a semester start the user confirms.",
  "The document may be in any language (including Estonian). Transcribe titles, topics and readings in the document's own language; field names and weekday names stay English. Lower the date confidence whenever a date was hard to read, ambiguous (03/04), or inferred from layout rather than printed.",
  "excluded: everything you deliberately did not extract (office hours, holidays, administrative notices, grading policies) as {title, reason} so the user can see what was skipped and why. Excluded items must never appear in the extracted lists.",
  "If the document contains several courses, return one course object per course. Return an empty courses array only when the document is not a syllabus at all.",
].join(" ");

type SyllabusBody = {
  kind?: unknown;
  data?: unknown;
  text?: unknown;
  mimeType?: unknown;
  today?: unknown;
  timeZone?: unknown;
};

export async function POST(request: Request) {
  const guard = await requireAiUser(request);
  if (guard.response) return guard.response;

  if (bodyTooLarge(request.headers, MAX_BODY_BYTES)) {
    return NextResponse.json({ error: "That file is too large. Syllabi up to 10 MB are supported." }, { status: 400 });
  }
  let body: SyllabusBody;
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Send a syllabus file to import." }, { status: 400 }); }

  const kind = body.kind;
  if (kind !== "pdf" && kind !== "docx" && kind !== "image" && kind !== "text") {
    return NextResponse.json({ error: "Choose a PDF syllabus, a .docx, a photo of a printed syllabus, or paste the syllabus text." }, { status: 400 });
  }
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "Aevia AI is temporarily unavailable. Please try again later." }, { status: 503 });
  }
  const today = resolveToday(body.today);

  // Ingestion runs BEFORE the reservation: rejected files (wrong type,
  // scanned PDF, empty document) never consume the import bucket or any
  // allowance — same rule as the rota route's reserve-after-validation.
  let documentText = "";
  let image: { data: string; mimeType: string } | null = null;
  const ingestNotes: Array<{ title: string; reason: string }> = [];
  try {
    if (kind === "image") {
      if (typeof body.data !== "string" || typeof body.mimeType !== "string" || !IMAGE_MIME_TYPES.has(body.mimeType)) {
        return NextResponse.json({ error: "Choose a PNG, JPG, or WebP photo of the syllabus." }, { status: 400 });
      }
      const base64 = body.data.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
      if (!base64 || base64.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
        || Math.floor(base64.length * 3 / 4) > MAX_IMAGE_BYTES || !matchesDeclaredImageType(base64, body.mimeType)) {
        return NextResponse.json({ error: "The photo is empty, larger than 5 MB, or not the image type it claims to be." }, { status: 400 });
      }
      image = { data: base64, mimeType: body.mimeType };
    } else if (kind === "text") {
      if (typeof body.text !== "string") {
        return NextResponse.json({ error: "Paste the syllabus text to import." }, { status: 400 });
      }
      documentText = cleanDocumentText(body.text);
      if (documentText.length < 100) {
        return NextResponse.json({ error: "That text is too short to be a syllabus. Paste the full course outline." }, { status: 400 });
      }
    } else {
      if (typeof body.data !== "string") {
        return NextResponse.json({ error: "Send a syllabus file to import." }, { status: 400 });
      }
      const bytes = Buffer.from(body.data.replace(/^data:[^;]+;base64,/, ""), "base64");
      if (kind === "pdf") {
        if (!isPdfBytes(bytes) || bytes.length > SYLLABUS_MAX_PDF_BYTES) {
          return NextResponse.json({ error: "Choose a PDF syllabus of 10 MB or smaller." }, { status: 400 });
        }
        const extracted = await extractPdfText(bytes);
        if (extracted.scanned) {
          // Scanned PDFs are refused plainly (plan §1): page-render +
          // vision is v1.1; the photo path takes the same pages today.
          return NextResponse.json({
            error: "This PDF is a scan — it has no readable text layer. Upload photos of the pages instead and Aevia will read those.",
            scanned: true,
            excluded: ingestNotes,
          }, { status: 422 });
        }
        documentText = extracted.pages.slice(0, extracted.extractedPages).join("\n\n");
        if (extracted.truncated) {
          ingestNotes.push({ title: "Document shortened", reason: `Only the first ${extracted.extractedPages} of ${extracted.pageCount} pages were read (40-page import limit).` });
        }
      } else {
        if (!isDocxBytes(bytes) || bytes.length > SYLLABUS_MAX_DOCX_BYTES) {
          return NextResponse.json({ error: "Choose a .docx syllabus of 10 MB or smaller." }, { status: 400 });
        }
        documentText = await extractDocxText(bytes);
        if (documentText.length < 100) {
          return NextResponse.json({ error: "No readable text was found in that document. Try the PDF or paste the text instead." }, { status: 422 });
        }
      }
    }
  } catch {
    return NextResponse.json({ error: "Aevia couldn't read that file. Try the PDF, a photo of the pages, or pasting the text." }, { status: 422 });
  }

  let cappedText = "";
  if (!image) {
    const capped = capDocumentText(documentText);
    cappedText = capped.text;
    if (capped.truncated) {
      ingestNotes.push({ title: "Document shortened", reason: "The syllabus text was longer than one import can read; the first part was used. Split the document and import the rest separately if items are missing." });
    }
  }

  // Fair-use metering (plan §8): in-bucket imports reserve at weight 0
  // (no AI-credit draw); over-bucket falls back to normal AI counting.
  // The €50/mo ceiling applies on both paths.
  const reservation = await reserveImportCall({
    userId: guard.userId,
    plan: guard.plan,
    accountCreatedAt: guard.accountCreatedAt,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
  if (!reservation.allowed) {
    return NextResponse.json(reservation.body, {
      status: reservation.status,
      headers: { "Retry-After": String(reservation.retryAfterSeconds) },
    });
  }

  try {
    const response = await generateAiContent(
      {
        systemInstruction: { parts: [{ text: `${INSTRUCTIONS}\nUser's current local date: ${today}.` }] },
        contents: [{
          role: "user",
          parts: image
            ? [
                { text: "Extract the course syllabus from these syllabus pages." },
                { inline_data: { mime_type: image.mimeType, data: image.data } },
              ]
            : [{ text: `Extract the course syllabus from this document text:\n\n${cappedText}` }],
        }],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 16384,
          reasoningEffort: "none",
        },
      },
      {
        kind: image ? "vision" : "extract",
        route: "import-syllabus",
        timeoutMs: image ? 25_000 : 50_000,
        spendReserveMicroEur: reservation.spendReserveMicroEur, userId: guard.userId, units: reservation.ledgerUnits,
        onSpendRecorded: reservation.markSpendRecorded,
        validateText: (text) => {
          const candidate = parseModelJson(text);
          return isRecord(candidate) && (Array.isArray(candidate.courses) || isRecord(candidate.course));
        },
      },
    );
    if (!response.ok) {
      await reservation.refund();
      console.warn("Syllabus import failed", { status: response.status });
      if (response.status === 401 || response.status === 403) {
        return NextResponse.json({ error: "Aevia AI is temporarily unavailable. Please try again later." }, { status: 502 });
      }
      return NextResponse.json({ error: "Aevia's syllabus reader is temporarily unavailable. Please try again in a moment." }, { status: 503 });
    }
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? "").join("");
    const candidate = parseModelJson(text);
    if (!isRecord(candidate)) {
      await reservation.refund();
      return NextResponse.json({ error: "Aevia's syllabus reader is temporarily unavailable. Please try again in a moment." }, { status: 503 });
    }
    const courses: CourseSyllabus[] = normalizeSyllabus(candidate);
    const excluded = [...ingestNotes, ...normalizeImportExcluded(candidate)];
    console.info("Syllabus import extraction", {
      courseCount: courses.length,
      bucket: reservation.bucket,
      importsUsed: reservation.importsUsed,
    });
    if (!courses.length) {
      // Parseable-but-useless: no course structure found — the import
      // slot/allowance comes back, same refund rule as the rota route.
      await reservation.refund();
      return NextResponse.json({
        error: "No course structure was readable in that document. Check it is a syllabus (course outline with weeks, deadlines or class times) and try again.",
        excluded,
      }, { status: 422 });
    }
    return NextResponse.json({
      courses,
      excluded,
      metering: { bucket: reservation.bucket, importsUsed: reservation.importsUsed, importsCap: reservation.importsCap },
    });
  } catch (error) {
    await reservation.refund();
    console.warn("Syllabus import request failed", {
      reason: error instanceof Error && error.name === "AbortError" ? "timeout" : "network_failure",
    });
    return NextResponse.json({ error: "Aevia's syllabus reader is temporarily unavailable. Please try again in a moment." }, { status: 503 });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseModelJson(value: unknown): unknown {
  if (typeof value !== "string") return null;
  try { return JSON.parse(value); } catch { return null; }
}

function matchesDeclaredImageType(base64: string, mimeType: string): boolean {
  // Same magic-byte check as the rota route: the declared type must not
  // disguise another format.
  const head = Buffer.from(base64.slice(0, 32), "base64");
  if (mimeType === "image/png") {
    return head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  }
  if (mimeType === "image/jpeg") {
    return head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return head.length >= 12 && head.toString("ascii", 0, 4) === "RIFF" && head.toString("ascii", 8, 12) === "WEBP";
  }
  return false;
}
