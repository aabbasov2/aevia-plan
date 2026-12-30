// Shared validation for AI model output (inventory 10/11, 30 Dec 2026).
// Model JSON is untrusted input: every route validates through here (or
// the route-local checks pinned by lib/ai-qa.test.mts) BEFORE deciding
// charge-vs-refund, so parseable-but-useless output never burns quota
// and poison values (past dates rolled +6 months, >1440m durations,
// 2400m estimates against the 480m task cap) never reach the store.

export const TASK_DURATION_CAP_MINUTES = 480;
export const EVENT_DURATION_CAP_MINUTES = 1440;
export const EVENT_KINDS = ["meeting", "task", "focus"] as const;
export type AiEventKind = (typeof EVENT_KINDS)[number];

export function isEventKind(value: unknown): value is AiEventKind {
  return typeof value === "string" && (EVENT_KINDS as readonly string[]).includes(value);
}

export function isRealDateString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

export function addDaysToDateString(value: string, days: number): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export function dateDiffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/**
 * Client-supplied "today" is only trusted within ±2 days of the server
 * date (timezone skew). A forged year-9999/Feb-30 today must not move
 * every past/future validation window with it.
 */
export function resolveToday(value: unknown, now = new Date()): string {
  const serverToday = now.toISOString().slice(0, 10);
  if (!isRealDateString(value)) return serverToday;
  return Math.abs(dateDiffDays(serverToday, value)) <= 2 ? value : serverToday;
}

export function validTimeZone(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 80) return "UTC";
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value;
  } catch {
    return "UTC";
  }
}

export function isValidTimeString(value: unknown): value is string {
  return typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** True when the text parses as a JSON object (fallback-model trigger). */
export function isJsonObjectText(text: string): boolean {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed);
  } catch {
    return false;
  }
}

// --- Calendar screenshot import -------------------------------------------

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
// A screenshot shows a current-ish week/month view. Candidates outside
// this window are model misreads, not dates to silently roll forward:
// the old future-first sort turned "Mon 28" (past) into ~6 months ahead.
export const IMPORT_PAST_WINDOW_DAYS = 14;
export const IMPORT_FUTURE_WINDOW_DAYS = 62;

export type ImportFieldConfidence = {
  title: number;
  date: number;
  start: number;
  duration: number;
};

export type ExtractedImportEvent = {
  title: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  kind: AiEventKind;
  confidence: number;
  /** Per-field certainty (0-1) so the confirm UI can flag exactly which
   * field to check instead of a blanket "uncertain" on the whole event. */
  fieldConfidence: ImportFieldConfidence;
  /** Short raw reader observation about this block ("" when none). */
  note: string;
  needsReview: boolean;
};

/** Below this, a field is flagged in the confirm UI with a gold seam. */
export const LOW_CONFIDENCE_THRESHOLD = 0.65;

export function lowConfidenceFields(
  event: ExtractedImportEvent,
): Array<keyof ImportFieldConfidence> {
  return (Object.keys(event.fieldConfidence) as Array<keyof ImportFieldConfidence>)
    .filter((field) => event.fieldConfidence[field] < LOW_CONFIDENCE_THRESHOLD);
}

export type ExcludedImportItem = {
  title: string;
  reason: string;
};

/**
 * Items the reader saw but deliberately did not extract (all-day banners,
 * multi-day bars, untimed notes). Surfaced in the confirm UI so a skipped
 * item is a visible decision, not a silent omission. Untrusted model
 * output: titles/reasons are clamped, junk dropped, duplicates merged.
 */
export function normalizeImportExcluded(value: unknown): ExcludedImportItem[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const excluded = (value as Record<string, unknown>).excluded;
  if (!Array.isArray(excluded)) return [];
  const seen = new Set<string>();
  const items: ExcludedImportItem[] = [];
  for (const raw of excluded.slice(0, 40)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const title = typeof record.title === "string"
      ? record.title.trim().replace(/\s+/g, " ").slice(0, 180)
      : "";
    if (!title) continue;
    const reasonText = typeof record.reason === "string"
      ? record.reason.trim().replace(/\s+/g, " ").slice(0, 200)
      : "";
    const reason = reasonText || "Not a timed event";
    const key = `${title.toLowerCase()}|${reason.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ title, reason });
    if (items.length >= 20) break;
  }
  return items;
}

function extractDay(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.match(/\b([1-9]|[12]\d|3[01])\b/);
  return match ? Number(match[1]) : null;
}

/**
 * Resolve a screenshot column header to a date near today. Returns the
 * closest matching candidate inside the import window — past dates stay
 * past (flagged needsReview by the caller), never rolled +6 months.
 * Null when nothing plausible matches (event is dropped, not invented).
 */
export function resolveImportDate(
  value: Record<string, unknown>,
  today: string,
): { date: string; past: boolean } | null {
  const inWindow = (date: string) => {
    const diff = dateDiffDays(today, date);
    return diff >= -IMPORT_PAST_WINDOW_DAYS && diff <= IMPORT_FUTURE_WINDOW_DAYS;
  };
  const explicit = typeof value.date === "string" && isRealDateString(value.date) ? value.date : null;
  if (explicit) return inWindow(explicit) ? { date: explicit, past: explicit < today } : null;

  const day = typeof value.dayOfMonth === "number" ? value.dayOfMonth : extractDay(value.dayOfMonth ?? value.dateText);
  const weekday = typeof value.weekday === "string" ? value.weekday.toLowerCase() : "";
  const weekdayIndex = WEEKDAYS.indexOf(weekday);
  const month = typeof value.month === "number" && value.month >= 1 && value.month <= 12 ? value.month : null;
  const year = typeof value.year === "number" && value.year >= 1900 && value.year <= 2200 ? value.year : null;
  const todayYear = Number(today.slice(0, 4));

  if (day && day >= 1 && day <= 31) {
    const years = year ? [year] : [todayYear - 1, todayYear, todayYear + 1];
    const months = month ? [month] : Array.from({ length: 12 }, (_, index) => index + 1);
    const matches: Array<{ date: string; distance: number }> = [];
    for (const candidateYear of years) for (const candidateMonth of months) {
      const date = `${candidateYear}-${String(candidateMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
      if (!isRealDateString(date) || !inWindow(date)) continue;
      if (weekdayIndex >= 0 && new Date(`${date}T00:00:00Z`).getUTCDay() !== weekdayIndex) continue;
      matches.push({ date, distance: Math.abs(dateDiffDays(today, date)) });
    }
    matches.sort((a, b) => a.distance - b.distance || (a.date < b.date ? -1 : 1));
    if (matches[0]) return { date: matches[0].date, past: matches[0].date < today };
    // Day number given but no plausible date: do not fall through to a
    // weekday-only guess that invents a different day.
    return null;
  }

  if (weekdayIndex >= 0) {
    for (let offset = 0; offset <= 7; offset += 1) {
      const date = addDaysToDateString(today, offset);
      if (new Date(`${date}T00:00:00Z`).getUTCDay() === weekdayIndex) return { date, past: false };
    }
  }
  return null;
}

function parseImportTime(value: unknown): string {
  if (typeof value !== "string") return "";
  const cleaned = value.trim().toLowerCase().replace(/\./g, "");
  const match = cleaned.match(/\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm)?\b/);
  if (!match) return "";
  let hour = Number(match[1]);
  const minute = Number(match[2] ?? "0");
  if (hour > 23 || (match[3] && (hour < 1 || hour > 12))) return "";
  if (match[3] === "pm" && hour < 12) hour += 12;
  if (match[3] === "am" && hour === 12) hour = 0;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function inferImportKind(title: string, supplied: unknown): AiEventKind {
  if (isEventKind(supplied)) return supplied;
  const normalized = title.toLowerCase();
  if (/\bfocus\b|\bbreak\b/.test(normalized)) return "focus";
  if (/\btask\b|\bwork on\b|\bwrap up\b/.test(normalized)) return "task";
  return "meeting";
}

export function normalizeImportEvents(value: unknown, today: string): ExtractedImportEvent[] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  const events = (value as Record<string, unknown>).events;
  if (!Array.isArray(events)) return [];
  return events.slice(0, 100).flatMap((raw): ExtractedImportEvent[] => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
    const record = raw as Record<string, unknown>;
    if (typeof record.title !== "string" || !record.title.trim()) return [];
    const resolved = resolveImportDate(record, today);
    if (!resolved) return [];
    const startTime = parseImportTime(record.startTime);
    const endTime = parseImportTime(record.endTime);
    let durationMinutes = 0;
    if (startTime && endTime) {
      const [startHour, startMinute] = startTime.split(":").map(Number);
      const [endHour, endMinute] = endTime.split(":").map(Number);
      durationMinutes = (endHour * 60 + endMinute) - (startHour * 60 + startMinute);
      // end <= start is a misread (end == start used to become a 24h
      // event). Flag for review with no duration instead of poisoning
      // the calendar; the user sets the real end in the review step.
      if (durationMinutes < 5 || durationMinutes > EVENT_DURATION_CAP_MINUTES) durationMinutes = 0;
    }
    const confidenceValue = record.confidence;
    const hasConfidence = typeof confidenceValue === "number" && Number.isFinite(confidenceValue);
    const confidence = hasConfidence ? Math.max(0, Math.min(1, confidenceValue)) : 0;
    // Per-field certainty: model-supplied when present (clamped), else the
    // overall confidence, then locally downgraded where the value is
    // derived rather than read (weekday-only date, missing start, or a
    // duration we could not compute) so the flag points at the real gap.
    const clamp01 = (value: unknown, fallback: number) =>
      typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
    const rawFields = record.fieldConfidence && typeof record.fieldConfidence === "object" && !Array.isArray(record.fieldConfidence)
      ? record.fieldConfidence as Record<string, unknown>
      : {};
    const fieldConfidence: ImportFieldConfidence = {
      title: clamp01(rawFields.title, confidence),
      date: clamp01(rawFields.date, confidence),
      start: clamp01(rawFields.start, confidence),
      duration: clamp01(rawFields.duration, confidence),
    };
    if (!startTime) fieldConfidence.start = 0;
    if (durationMinutes === 0) fieldConfidence.duration = 0;
    if (resolved.past) fieldConfidence.date = Math.min(fieldConfidence.date, 0.5);
    const note = typeof record.note === "string"
      ? record.note.trim().replace(/\s+/g, " ").slice(0, 200)
      : "";
    return [{
      title: record.title.trim().replace(/\s+/g, " ").slice(0, 180),
      date: resolved.date,
      startTime,
      durationMinutes,
      kind: inferImportKind(record.title, record.kind),
      confidence,
      fieldConfidence,
      note,
      needsReview: record.needsReview === true || resolved.past || !startTime || durationMinutes === 0 || !hasConfidence || confidence < LOW_CONFIDENCE_THRESHOLD || durationMinutes >= 240
        || Object.values(fieldConfidence).some((value) => value < LOW_CONFIDENCE_THRESHOLD),
    }];
  });
}

// --- Disruption interpretation --------------------------------------------

export type DisruptionEventInput = { id: string; start: string; durationMinutes: number };

function zonedDateTimeToUtcMs(date: string, time: string, timeZone: string): number {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(new Date(guess));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"));
    return guess - (wall - guess);
  } catch {
    return guess;
  }
}

export type DisruptionValidation =
  | { ok: true; value: { kind: string; date: string; startTime: string; endTime: string; eventId: string; newEndTime: string; summary: string; clarification: string } }
  | { ok: false; error: string };

/**
 * Validate a disruption interpretation. Past dates never replan a past
 * week, and a meeting overrun can never stretch an event past 1440m
 * (the old date+time arithmetic allowed multi-day poison durations).
 */
export function validateDisruption(
  parsed: Record<string, unknown>,
  input: { today: string; timeZone: string; events: DisruptionEventInput[] },
): DisruptionValidation {
  const fail = (error: string): DisruptionValidation => ({ ok: false, error });
  const kind = parsed.kind;
  if (kind !== "unavailable_window" && kind !== "meeting_overrun" && kind !== "clarification") {
    return fail("Aevia couldn't verify that change. Try rephrasing it.");
  }
  if (typeof parsed.summary !== "string" || typeof parsed.clarification !== "string") {
    return fail("Aevia couldn't verify that change. Try rephrasing it.");
  }
  const summary = parsed.summary.trim().slice(0, 240);
  const clarification = parsed.clarification.trim().slice(0, 240);
  if (kind === "clarification") {
    // Parseable but useless: a clarification with no question is a
    // dead end the user paid quota for. Refund path in the route.
    if (!clarification) return fail("Aevia couldn't work out what changed. Try naming the meeting or the time window.");
    return { ok: true, value: { kind, date: "", startTime: "", endTime: "", eventId: "", newEndTime: "", summary, clarification } };
  }
  if (!summary) return fail("Aevia couldn't verify that change. Try rephrasing it.");
  if (!isRealDateString(parsed.date)) {
    return fail("Aevia couldn't verify the date of that change. Try including the day it happens.");
  }
  if (parsed.date < input.today) {
    return fail("That change is in the past, so there's nothing to replan. Describe a change from today onwards.");
  }
  if (dateDiffDays(input.today, parsed.date) > 31) {
    return fail("Aevia can only replan around changes in the next month. Try a nearer date.");
  }
  const base = { kind, date: parsed.date, summary, clarification };
  if (kind === "unavailable_window") {
    if (!isValidTimeString(parsed.startTime) || !isValidTimeString(parsed.endTime) || parsed.startTime >= parsed.endTime) {
      return fail("Aevia couldn't verify the unavailable time window. Try including a start and end time.");
    }
    return { ok: true, value: { ...base, startTime: parsed.startTime, endTime: parsed.endTime, eventId: "", newEndTime: "" } };
  }
  const event = typeof parsed.eventId === "string"
    ? input.events.find((candidate) => candidate.id === parsed.eventId)
    : undefined;
  if (!event || !isValidTimeString(parsed.newEndTime)) {
    return fail("Aevia couldn't match that meeting to your calendar. Try naming it and its new end time.");
  }
  const eventStartMs = Date.parse(event.start);
  if (!Number.isFinite(eventStartMs)) {
    return fail("Aevia couldn't match that meeting to your calendar. Try naming it and its new end time.");
  }
  const newEndMs = zonedDateTimeToUtcMs(parsed.date, parsed.newEndTime, input.timeZone);
  const durationMinutes = Math.round((newEndMs - eventStartMs) / 60_000);
  if (durationMinutes > EVENT_DURATION_CAP_MINUTES) {
    return fail("That would make the meeting longer than 24 hours, which Aevia can't schedule. Check the new end time and try again.");
  }
  if (durationMinutes <= event.durationMinutes) {
    return fail("The new end time needs to be later than the meeting's current end. Try including when it actually finished.");
  }
  return { ok: true, value: { ...base, startTime: "", endTime: "", eventId: event.id, newEndTime: parsed.newEndTime } };
}

// --- Task estimate ----------------------------------------------------------

export type EstimateShape = {
  title: string;
  durationMinutes: number;
  sessionMinutes: number;
  sessions: number;
  deadline?: string;
  confidence: number;
  rationale: string;
  source: "ai" | "fallback";
};

/** Align any estimate (AI or deterministic) with the 480m task cap. */
export function capEstimate<T extends EstimateShape>(estimate: T): T {
  const durationMinutes = Math.min(Math.max(15, Math.round(estimate.durationMinutes)), TASK_DURATION_CAP_MINUTES);
  const sessionMinutes = Math.min(Math.max(5, Math.round(estimate.sessionMinutes)), durationMinutes);
  return {
    ...estimate,
    durationMinutes,
    sessionMinutes,
    sessions: Math.max(1, Math.ceil(durationMinutes / sessionMinutes)),
  };
}

/**
 * An estimate is only worth charging for when the model actually
 * returned a title and a duration. `{}` used to be stamped source:"ai"
 * with fallback values and charged as a real AI answer.
 */
export function isUsableEstimateOutput(parsed: unknown): parsed is Record<string, unknown> {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
  const record = parsed as Record<string, unknown>;
  return typeof record.title === "string" && record.title.trim().length > 0
    && typeof record.durationMinutes === "number" && Number.isFinite(record.durationMinutes)
    && record.durationMinutes > 0;
}

/**
 * Deadline sanity: real calendar date, not in the past, not year-9999.
 * Invalid model deadlines are dropped (fallback's stated deadline, if
 * any, wins in the route) rather than silently rolled by Date.parse.
 */
export function sanitizeEstimateDeadline(value: unknown, now = new Date()): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const datePart = value.trim().slice(0, 10);
  if (!isRealDateString(datePart)) return undefined;
  const parsedMs = Date.parse(value);
  if (!Number.isFinite(parsedMs)) return undefined;
  if (parsedMs <= now.getTime()) return undefined;
  if (parsedMs > now.getTime() + 2 * 365 * 86_400_000) return undefined;
  return new Date(parsedMs).toISOString();
}

// --- Task / command interpretation -----------------------------------------

export function taskOutputError(parsed: Record<string, unknown>, today: string): string | null {
  if (parsed.needsClarification === true) {
    const clarification = typeof parsed.clarification === "string" ? parsed.clarification.trim() : "";
    if (!clarification) return "Aevia couldn't work out that task. Try adding how long it takes.";
    return null;
  }
  if (typeof parsed.deadlineDate === "string" && parsed.deadlineDate) {
    if (!isRealDateString(parsed.deadlineDate)) return "Aevia couldn't verify that deadline. Try naming the day again.";
    if (parsed.deadlineDate < today) return "That deadline is in the past. Check the date and try again.";
    if (dateDiffDays(today, parsed.deadlineDate) > 2 * 365) return "That deadline is too far ahead for Aevia to plan. Check the date and try again.";
  }
  return null;
}

/** Parseable-but-useless command output: no answer the client can show. */
export function commandOutputUseless(parsed: Record<string, unknown>): boolean {
  const response = typeof parsed.response === "string" ? parsed.response.trim() : "";
  const clarification = typeof parsed.clarification === "string" ? parsed.clarification.trim() : "";
  if (parsed.intent === "clarify" || parsed.intent === "chat" || parsed.intent === "out_of_scope" || parsed.intent === "recover") {
    return !response && !clarification;
  }
  return false;
}

export function isUsableFocusStep(step: unknown): step is string {
  return typeof step === "string" && step.trim().split(/\s+/).filter(Boolean).length >= 3;
}
