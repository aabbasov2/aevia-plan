import { NextResponse } from "next/server";
import { requireAiUser } from "@/lib/api-guard";
import { normalizeImportEvents, normalizeImportExcluded, resolveToday } from "@/lib/ai-parse";
import { reserveImportCall } from "@/lib/ai-quota";
import { bodyTooLarge } from "@/lib/ai-request";
import { generateAiContent } from "@/lib/ai-provider";

export const maxDuration = 60;

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

const INSTRUCTIONS = [
  "Act as a careful OCR reader for a calendar screenshot. Return JSON only, with an events array and an excluded array. Accuracy matters more than returning many events.",
  "First identify the weekday/date column headers, the all-day event lane, and the timed grid using its hour labels and horizontal grid lines. Only extract colored blocks whose rectangles are visibly inside the timed grid. Ignore every all-day banner, including multi-day bars, even if it contains a readable title. Never convert an all-day banner into a 09:00-to-17:00 (or other timed) event.",
  "Scan the calendar one date column at a time, from left to right, and inspect each timed-grid block from top to bottom. Include every timed block in each column, including narrow blocks and blocks that overlap other blocks. Transcribe each separate timed block once. Do not infer recurring events, fill gaps, or invent events based on patterns. Preserve readable title text; use a short partial title rather than guessing. If it is unclear whether a block is in the all-day lane or timed grid, omit it rather than assigning a guessed time.",
  "For each block return: title (string), weekday (full weekday name from its column), dayOfMonth (integer shown in that column header, or null), month (integer 1-12 only if visibly shown, otherwise null), year (integer only if visibly shown, otherwise null), startTime and endTime (24-hour HH:mm), confidence (0-1), fieldConfidence (object with title, date, start, duration — each 0-1, your certainty for that specific field, lowered when that field was estimated or partially unreadable), note (a short plain-text observation about this block, e.g. 'title cut off at the column edge' or 'end time estimated from the grid', or an empty string), and needsReview (boolean). Keep overlapping blocks as separate events. Do not combine neighboring blocks.",
  "Also return an excluded array: every visible item you deliberately did not extract — each all-day banner, multi-day bar, holiday marker, or untimed note — as an object {title, reason} with a short reason such as 'All-day banner — no timed block'. Excluded items must never appear in events; the list exists so the user can see what was skipped and why.",
  "Use the time labels and grid lines to estimate block boundaries to the nearest 15 minutes. Mark needsReview=true for uncertain titles or boundaries, and for any event lasting 4 hours or longer so the user can verify it is a timed block rather than an all-day banner. Return an empty events array only when there are no visible timed blocks.",
  "Do not calculate ISO dates. Aevia will resolve them from the visible weekday/day number and the user's current local date. Do not include all-day banners.",
].join(" ");

export async function POST(request: Request) {
  const guard = await requireAiUser(request);
  if (guard.response) return guard.response;

  if (bodyTooLarge(request.headers, 8 * 1024 * 1024)) {
    return NextResponse.json({ error: "The screenshot must be 5 MB or smaller." }, { status: 400 });
  }
  let body: { image?: unknown; mimeType?: unknown; today?: unknown; timeZone?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Send a valid image to import." }, { status: 400 }); }
  if (typeof body.image !== "string" || typeof body.mimeType !== "string" || !MIME_TYPES.has(body.mimeType)) {
    return NextResponse.json({ error: "Choose a PNG, JPG, or WebP calendar screenshot." }, { status: 400 });
  }
  const base64 = body.image.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, "");
  if (!base64 || base64.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 8 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return NextResponse.json({ error: "The screenshot is empty or larger than 5 MB." }, { status: 400 });
  }
  if (Math.floor(base64.length * 3 / 4) > MAX_IMAGE_BYTES) {
    return NextResponse.json({ error: "The screenshot must be 5 MB or smaller." }, { status: 400 });
  }
  if (!matchesDeclaredImageType(base64, body.mimeType)) {
    return NextResponse.json({ error: "Choose a PNG, JPG, or WebP calendar screenshot." }, { status: 400 });
  }
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "Aevia AI is temporarily unavailable. Please try again later." }, { status: 503 });
  }

  const today = resolveToday(body.today);

  // Fair-use import metering (syllabus plan §8): imports draw from the
  // per-semester import bucket first (no AI-credit cost); past the cap
  // they fall back to AI credits at vision weight. Reserve after image
  // validation so rejected uploads never consume either bucket; refund
  // on provider failure.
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
    // Screenshot vision via the shared AI provider helper: same retry, timeout
    // and cost recording as every other AI route (no direct fetch here).
    const response = await generateAiContent(
      {
        systemInstruction: {
          parts: [{ text: `${INSTRUCTIONS}\nUser's current local date: ${today}.` }],
        },
        contents: [{
          role: "user",
          parts: [
            { text: "Transcribe the timed events from this calendar image." },
            { inline_data: { mime_type: body.mimeType, data: base64 } },
          ],
        }],
        generationConfig: {
          responseMimeType: "application/json",
          maxOutputTokens: 8192,
          reasoningEffort: "none",
        },
      },
      {
        kind: "vision",
        route: "import-calendar",
        spendReserveMicroEur: reservation.spendReserveMicroEur, userId: guard.userId, units: reservation.ledgerUnits,
        onSpendRecorded: reservation.markSpendRecorded,
        validateText: (text) => {
          const candidate = parseModelJson(text);
          return isRecord(candidate) && Array.isArray(candidate.events);
        },
      },
    );
    if (!response.ok) {
      await reservation.refund();
      console.warn("Calendar import failed", { status: response.status });
      if (response.status === 401 || response.status === 403) {
        return NextResponse.json({ error: "Aevia AI is temporarily unavailable. Please try again later." }, { status: 502 });
      }
      return NextResponse.json({ error: "Aevia's calendar reader is temporarily unavailable. Please try again in a moment." }, { status: 503 });
    }
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? "").join("");
    const candidate = parseModelJson(text);
    if (!isRecord(candidate) || !Array.isArray(candidate.events)) {
      await reservation.refund();
      console.warn("Calendar import returned invalid event data");
      return NextResponse.json({ error: "Aevia's calendar reader is temporarily unavailable. Please try again in a moment." }, { status: 503 });
    }
    const events = normalizeImportEvents(candidate, today);
    const excluded = normalizeImportExcluded(candidate);
    console.info("Calendar import extraction", { eventCount: events.length, excludedCount: excluded.length });
    if (!events.length) {
      // Parseable-but-useless (events:[] or nothing resolvable): the
      // user got no import, so the bucket/allowance comes back. The
      // excluded list still travels with the error so the UI can show
      // what was seen and skipped (e.g. only all-day banners).
      await reservation.refund();
      return NextResponse.json({ error: "No timed events were readable. Try a sharper screenshot with the dates and times visible.", excluded }, { status: 422 });
    }
    return NextResponse.json({ events, excluded });
  } catch (error) {
    await reservation.refund();
    console.warn("Calendar import request failed", {
      reason: error instanceof Error && error.name === "AbortError" ? "timeout" : "network_failure",
    });
    return NextResponse.json({ error: "Aevia's calendar reader is temporarily unavailable. Please try again in a moment." }, { status: 503 });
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
  // Verify magic bytes so the declared type cannot disguise another format.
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
