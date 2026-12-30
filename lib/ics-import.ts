export type IcsImportItem = {
  title: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  kind: "meeting" | "task" | "focus";
  confidence: number;
  needsReview: boolean;
  allDay?: boolean;
  /** Date-only all-day convention (YYYY-MM-DD) when allDay. */
  allDayDate?: string;
  /**
   * Stable identity for re-import dedupe: UID + occurrence key when the
   * file carries a UID, otherwise a content key. Persisted on the imported
   * calendar event so importing the same file again adds nothing.
   */
  icsUid: string;
  /** TRANSP:TRANSPARENT items stay visible but do not reserve capacity. */
  availability?: "free";
};

export type IcsSkippedEvent = { title: string; reason: string };

export type IcsImportResult = {
  items: IcsImportItem[];
  /** Per-event failures: one bad event never bricks the whole file. */
  skipped: IcsSkippedEvent[];
  /** True when the 500-event cap cut the import short. */
  truncated: boolean;
};

type Property = { name: string; params: Record<string, string>; value: string };
type CalendarEvent = { properties: Property[] };
type IcsDate = { year: number; month: number; day: number; hour: number; minute: number; second: number; dateOnly: boolean; utc: boolean; timezone?: string };
type Recurrence = { frequency: string; interval: number; count?: number; until?: IcsDate; weekdays?: number[]; monthDays?: number[]; months?: number[] };
type VTimezoneRule = { offsetMinutes: number; month: number; ordinal: number; weekday: number; hour: number; minute: number };
type VTimezone = { standard?: VTimezoneRule; daylight?: VTimezoneRule; fixedOffsetMinutes?: number };

const WEEKDAYS: Record<string, number> = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const EVENT_LIMIT = 500;
const EXPANSION_BUDGET = 25_000_000;

// Outlook/Windows TZID names -> IANA. "FLE Standard Time" is Tallinn/Helsinki,
// the local user base; without this map every Outlook export failed wholesale.
const WINDOWS_TIMEZONES: Record<string, string> = {
  "FLE Standard Time": "Europe/Tallinn",
  "E. Europe Standard Time": "Europe/Chisinau",
  "GTB Standard Time": "Europe/Bucharest",
  "W. Europe Standard Time": "Europe/Berlin",
  "Central Europe Standard Time": "Europe/Budapest",
  "Central European Standard Time": "Europe/Warsaw",
  "Romance Standard Time": "Europe/Paris",
  "GMT Standard Time": "Europe/London",
  "Greenwich Standard Time": "Atlantic/Reykjavik",
  "Eastern Standard Time": "America/New_York",
  "US Eastern Standard Time": "America/Indianapolis",
  "Central Standard Time": "America/Chicago",
  "Canada Central Standard Time": "America/Regina",
  "Central Standard Time (Mexico)": "America/Mexico_City",
  "Mountain Standard Time": "America/Denver",
  "US Mountain Standard Time": "America/Phoenix",
  "Pacific Standard Time": "America/Los_Angeles",
  "Pacific Standard Time (Mexico)": "America/Tijuana",
  "Alaskan Standard Time": "America/Anchorage",
  "Hawaiian Standard Time": "Pacific/Honolulu",
  "Atlantic Standard Time": "America/Halifax",
  "Newfoundland Standard Time": "America/St_Johns",
  "SA Eastern Standard Time": "America/Cayenne",
  "SA Western Standard Time": "America/La_Paz",
  "SA Pacific Standard Time": "America/Bogota",
  "E. South America Standard Time": "America/Sao_Paulo",
  "Argentina Standard Time": "America/Argentina/Buenos_Aires",
  "Chile Standard Time": "America/Santiago",
  "India Standard Time": "Asia/Kolkata",
  "China Standard Time": "Asia/Shanghai",
  "Tokyo Standard Time": "Asia/Tokyo",
  "Korea Standard Time": "Asia/Seoul",
  "Taipei Standard Time": "Asia/Taipei",
  "Singapore Standard Time": "Asia/Singapore",
  "SE Asia Standard Time": "Asia/Bangkok",
  "Myanmar Standard Time": "Asia/Yangon",
  "Bangladesh Standard Time": "Asia/Dhaka",
  "Nepal Standard Time": "Asia/Kathmandu",
  "Sri Lanka Standard Time": "Asia/Colombo",
  "Pakistan Standard Time": "Asia/Karachi",
  "Afghanistan Standard Time": "Asia/Kabul",
  "Iran Standard Time": "Asia/Tehran",
  "Arabic Standard Time": "Asia/Baghdad",
  "Arabian Standard Time": "Asia/Dubai",
  "Arab Standard Time": "Asia/Riyadh",
  "Israel Standard Time": "Asia/Jerusalem",
  "Jordan Standard Time": "Asia/Amman",
  "Middle East Standard Time": "Asia/Beirut",
  "Syria Standard Time": "Asia/Damascus",
  "Turkey Standard Time": "Europe/Istanbul",
  "Azerbaijan Standard Time": "Asia/Baku",
  "Caucasus Standard Time": "Asia/Yerevan",
  "Georgian Standard Time": "Asia/Tbilisi",
  "Russian Standard Time": "Europe/Moscow",
  "Belarus Standard Time": "Europe/Minsk",
  "Kaliningrad Standard Time": "Europe/Kaliningrad",
  "South Africa Standard Time": "Africa/Johannesburg",
  "Egypt Standard Time": "Africa/Cairo",
  "W. Central Africa Standard Time": "Africa/Lagos",
  "AUS Eastern Standard Time": "Australia/Sydney",
  "AUS Central Standard Time": "Australia/Darwin",
  "W. Australia Standard Time": "Australia/Perth",
  "Tasmania Standard Time": "Australia/Hobart",
  "New Zealand Standard Time": "Pacific/Auckland",
  "UTC": "UTC",
  "Coordinated Universal Time": "UTC",
};

/** Normalize a TZID: strip leading slash/quotes, map Windows names. */
export function normalizeIcsTimezone(timezone?: string): string | undefined {
  if (!timezone) return undefined;
  const cleaned = timezone.trim().replace(/^"+|"+$/g, "").replace(/^\//, "");
  return WINDOWS_TIMEZONES[cleaned] ?? cleaned;
}

// VTIMEZONE definitions from the file currently being parsed, for TZIDs
// Intl does not know (Outlook "Customized Time Zone" and friends).
let activeVTimezones = new Map<string, VTimezone>();

export function parseIcsCalendar(text: string, rangeStartValue: string, rangeEndValue: string): IcsImportItem[] {
  const result = parseIcsCalendarDetailed(text, rangeStartValue, rangeEndValue);
  if (!result.items.length) {
    throw new Error(result.skipped[0]
      ? `No importable events were found in this .ics file. First problem: ${result.skipped[0].reason}`
      : "No importable events were found in this .ics file.");
  }
  return result.items;
}

export function parseIcsCalendarDetailed(text: string, rangeStartValue: string, rangeEndValue: string): IcsImportResult {
  if (text.length > 8 * 1024 * 1024) throw new Error("This calendar file is larger than 8 MB.");
  const rangeStartDate = parseRangeDate(rangeStartValue);
  const rangeEndDate = parseRangeDate(rangeEndValue);
  if (!rangeStartDate || !rangeEndDate) throw new Error("Choose a valid start and end date for the import.");
  if (rangeEndDate.getTime() < rangeStartDate.getTime()) throw new Error("The import end date must be on or after its start date.");
  if ((rangeEndDate.getTime() - rangeStartDate.getTime()) / 86400000 > 366) throw new Error("Choose an import range of one year or less.");
  const rangeStart = { year: rangeStartDate.getFullYear(), month: rangeStartDate.getMonth() + 1, day: rangeStartDate.getDate() };
  const rangeEndExclusive = { year: rangeEndDate.getFullYear(), month: rangeEndDate.getMonth() + 1, day: rangeEndDate.getDate() + 1 };
  const rangeStartMs = rangeStartDate.getTime();
  const rangeEndMs = new Date(rangeEndDate.getFullYear(), rangeEndDate.getMonth(), rangeEndDate.getDate() + 1).getTime();
  const lines = text.replace(/^\uFEFF/, "").replace(/\r?\n[ \t]/g, "").replace(/\r/g, "").split("\n");
  if (!lines.some((line) => line.trim().toUpperCase() === "BEGIN:VCALENDAR")) throw new Error("This file doesn’t look like an iCalendar (.ics) file.");
  const sourceEvents: CalendarEvent[] = [];
  const vtimezones = new Map<string, VTimezone>();
  let current: CalendarEvent | null = null;
  let currentTz: { id: string; zone: VTimezone; component: "STANDARD" | "DAYLIGHT" | null; props: Property[] } | null = null;
  for (const line of lines) {
    const normalized = line.trimEnd();
    const upper = normalized.toUpperCase();
    if (upper === "BEGIN:VTIMEZONE") { currentTz = { id: "", zone: {}, component: null, props: [] }; continue; }
    if (upper === "END:VTIMEZONE") {
      if (currentTz?.id) vtimezones.set(currentTz.id, currentTz.zone);
      currentTz = null;
      continue;
    }
    if (currentTz) {
      if (upper === "BEGIN:STANDARD" || upper === "BEGIN:DAYLIGHT") { currentTz.component = upper.slice(6) as "STANDARD" | "DAYLIGHT"; currentTz.props = []; continue; }
      if (upper === "END:STANDARD" || upper === "END:DAYLIGHT") {
        const rule = parseVTimezoneRule(currentTz.props);
        if (rule) {
          if (currentTz.component === "STANDARD") currentTz.zone.standard = rule;
          else currentTz.zone.daylight = rule;
          currentTz.zone.fixedOffsetMinutes = currentTz.zone.standard?.offsetMinutes ?? rule.offsetMinutes;
        }
        currentTz.component = null;
        continue;
      }
      const property = parseProperty(normalized);
      if (property) {
        if (property.name === "TZID" && !currentTz.component) currentTz.id = property.value.trim();
        else if (currentTz.component) currentTz.props.push(property);
      }
      continue;
    }
    if (upper === "BEGIN:VEVENT") { current = { properties: [] }; continue; }
    if (upper === "END:VEVENT") { if (current) sourceEvents.push(current); current = null; continue; }
    if (current) {
      const property = parseProperty(normalized);
      if (property) current.properties.push(property);
    }
  }
  if (!sourceEvents.length) throw new Error("No calendar events were found in this .ics file.");

  const previousVTimezones = activeVTimezones;
  activeVTimezones = vtimezones;
  try {
    return importEvents(sourceEvents, { rangeStart, rangeEndExclusive, rangeStartMs, rangeEndMs });
  } finally {
    activeVTimezones = previousVTimezones;
  }
}

function importEvents(
  sourceEvents: CalendarEvent[],
  range: { rangeStart: { year: number; month: number; day: number }; rangeEndExclusive: { year: number; month: number; day: number }; rangeStartMs: number; rangeEndMs: number },
): IcsImportResult {
  const { rangeStart, rangeEndExclusive, rangeStartMs, rangeEndMs } = range;
  // RECURRENCE-ID overrides exclude the matching master occurrence;
  // RANGE=THISANDFUTURE excludes every master occurrence from that point.
  const overrideDates = new Map<string, number[]>();
  const overrideFrom = new Map<string, number>();
  for (const event of sourceEvents) {
    const recurrenceId = findProperty(event.properties, "RECURRENCE-ID");
    if (!recurrenceId) continue;
    const uid = valueOf(event.properties, "UID") || "";
    const date = parseDate(recurrenceId);
    if (!date) continue;
    const instant = safeInstant(date);
    if (instant === null) continue;
    if ((recurrenceId.params.RANGE ?? "").toUpperCase() === "THISANDFUTURE") {
      overrideFrom.set(uid, Math.min(overrideFrom.get(uid) ?? Infinity, instant));
    } else {
      overrideDates.set(uid, [...(overrideDates.get(uid) ?? []), instant]);
    }
  }

  // Imported events can last up to seven days, so expand recurring series from
  // a week before the chosen range to retain events that overlap its first day.
  const recurrenceStart = addDays(rangeStart, -7);
  const imported: IcsImportItem[] = [];
  const skipped: IcsSkippedEvent[] = [];
  let truncated = false;
  let expansionBudget = EXPANSION_BUDGET;

  for (const event of sourceEvents) {
    const properties = event.properties;
    const title = unescapeText(valueOf(properties, "SUMMARY") || "Untitled event").replace(/\s+/g, " ").trim().slice(0, 180) || "Untitled event";
    try {
      if (valueOf(properties, "STATUS")?.toUpperCase() === "CANCELLED") continue;
      const startProperty = findProperty(properties, "DTSTART");
      if (!startProperty) { skipped.push({ title, reason: "missing start date" }); continue; }
      const start = parseDate(startProperty);
      if (!start) { skipped.push({ title, reason: "unreadable start date" }); continue; }
      const uid = (valueOf(properties, "UID") || "").trim();
      const recurrenceIdProperty = findProperty(properties, "RECURRENCE-ID");
      const isOverride = Boolean(recurrenceIdProperty);
      const isThisAndFuture = (recurrenceIdProperty?.params.RANGE ?? "").toUpperCase() === "THISANDFUTURE";
      // Only a THISANDFUTURE override carries its own RRULE for the new
      // series; a plain override is a single moved instance.
      const recurrence = !isOverride || isThisAndFuture
        ? parseRecurrence(valueOf(properties, "RRULE")) : null;
      // Wholly out-of-range one-off events are ignored silently, including
      // any timezone/recurrence problems they carry.
      if (!recurrence && !isOverride) {
        const instant = safeInstant(start);
        if (instant !== null && (instant >= rangeEndMs + 7 * 86400000 || instant < rangeStartMs - 7 * 86400000)) continue;
      }
      validateTimezone(startProperty.params.TZID);
      const end = findProperty(properties, "DTEND");
      validateTimezone(end?.params.TZID);
      const parsedEnd = end ? parseDate(end) : null;
      if (end && !parsedEnd) { skipped.push({ title, reason: "unreadable end date" }); continue; }
      let duration = parsedEnd ? Math.round((toDate(parsedEnd).getTime() - toDate(start).getTime()) / 60000) : parseDuration(valueOf(properties, "DURATION"));
      if (start.dateOnly && parsedEnd?.dateOnly) {
        duration = Math.round((Date.UTC(parsedEnd.year, parsedEnd.month - 1, parsedEnd.day) - Date.UTC(start.year, start.month - 1, start.day)) / 60000);
      }
      if (duration < 0) { skipped.push({ title, reason: "ends before it starts" }); continue; }
      if (duration === 0) duration = start.dateOnly ? 1440 : 60;
      duration = Math.min(duration, 10080);
      // Exclusions compare as instants, not wall-clock strings: exporters mix
      // forms (TZID series with UTC EXDATE/RECURRENCE-ID), and naive keys both
      // miss real exclusions and invent false ones across zones.
      const excluded = new Set([...findProperties(properties, "EXDATE").flatMap((prop) =>
        prop.value.split(",").map((value) => parseDate({ ...prop, value })).filter((date): date is IcsDate => Boolean(date))
          .map(safeInstant).filter((instant): instant is number => instant !== null)
      ), ...(isOverride ? [] : overrideDates.get(uid) ?? [])]);
      const excludeFrom = isOverride ? undefined : overrideFrom.get(uid);

      let occurrences: IcsDate[];
      if (recurrence) {
        if (expansionBudget <= 0) { skipped.push({ title, reason: "too many recurring occurrences in this file" }); continue; }
        const expanded = expand(start, recurrence, recurrenceStart, rangeEndExclusive, expansionBudget);
        expansionBudget -= expanded.iterations;
        occurrences = expanded.occurrences;
      } else {
        occurrences = [start];
      }
      // RDATE adds extra occurrences alongside DTSTART/RRULE.
      for (const prop of findProperties(properties, "RDATE")) {
        for (const value of prop.value.split(",")) {
          const date = parseDate({ ...prop, value: value.trim() });
          if (date) occurrences.push(date);
        }
      }

      const common = { title, durationMinutes: duration, kind: inferKind(title), confidence: 1, needsReview: false,
        ...(valueOf(properties, "TRANSP")?.toUpperCase() === "TRANSPARENT" ? { availability: "free" as const } : {}) };
      for (const occurrence of occurrences) {
        const instant = safeInstant(occurrence);
        if (instant !== null && excluded.has(instant)) continue;
        if (instant !== null && excludeFrom !== undefined && instant >= excludeFrom) continue;
        if (occurrence.dateOnly) {
          const days = Math.max(1, Math.ceil(duration / 1440));
          for (let dayOffset = 0; dayOffset < days; dayOffset += 1) {
            const day = shiftDate(occurrence, dayOffset);
            const dayMs = new Date(day.year, day.month - 1, day.day).getTime();
            if (dayMs < rangeStartMs || dayMs >= rangeEndMs) continue;
            if (imported.length >= EVENT_LIMIT) { truncated = true; break; }
            const date = dateString(day);
            imported.push({
              ...common, date, startTime: "00:00", durationMinutes: 1440, allDay: true, allDayDate: date,
              icsUid: icsIdentity(uid, `date:${date}`, { ...common, date, startTime: "00:00", durationMinutes: 1440 }),
            });
          }
        } else {
          const local = toDate(occurrence);
          const eventEnd = new Date(local.getTime() + duration * 60000);
          if (local.getTime() >= rangeEndMs || eventEnd.getTime() <= rangeStartMs) continue;
          if (imported.length >= EVENT_LIMIT) { truncated = true; break; }
          const date = localDate(local);
          const startTime = String(local.getHours()).padStart(2, "0") + ":" + String(local.getMinutes()).padStart(2, "0");
          imported.push({
            ...common, date, startTime,
            icsUid: icsIdentity(uid, instant !== null ? `at:${instant}` : `${date}T${startTime}`, { ...common, date, startTime }),
          });
        }
        if (truncated) break;
      }
    } catch (error) {
      // Per-event isolation: report and keep importing the rest.
      skipped.push({ title, reason: error instanceof Error ? error.message : "could not be read" });
    }
    if (truncated) break;
  }
  imported.sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`));
  return { items: imported, skipped, truncated };
}

function icsIdentity(uid: string, occurrenceKey: string, item: { title: string; date: string; startTime: string; durationMinutes: number }): string {
  return uid ? `${uid}|${occurrenceKey}` : icsContentKey(item);
}

/** Content identity for events without a UID (and legacy imported events). */
export function icsContentKey(item: { title: string; date: string; startTime: string; durationMinutes: number }): string {
  return `content:${item.title.trim().toLowerCase().slice(0, 180)}|${item.date}|${item.startTime}|${item.durationMinutes}`;
}

type ExistingForDedupe = {
  icsUid?: string;
  title: string;
  start: string;
  durationMinutes: number;
  allDay?: boolean;
  allDayDate?: string;
};

/**
 * Split parsed items into fresh vs already-imported, matching on the stable
 * ICS identity first and on content (title + local date/time + duration)
 * for events imported before identities were persisted.
 */
export function partitionAlreadyImported<T extends IcsImportItem>(
  items: T[],
  existing: ExistingForDedupe[],
): { fresh: T[]; alreadyImported: T[] } {
  const knownIds = new Set(existing.map((event) => event.icsUid).filter(Boolean) as string[]);
  // Content matching is ONLY a fallback for legacy rows that never
  // persisted an ICS identity. When the existing event carries an icsUid,
  // identity is the whole test: two distinct events (different UIDs) that
  // merely share title/date/time/duration — e.g. two sections of the same
  // class — must not suppress each other (wave-2 QA ICS cluster).
  const knownContent = new Set(existing.filter((event) => !event.icsUid).map((event) => {
    const start = new Date(event.start);
    const date = event.allDay && event.allDayDate ? event.allDayDate : localDate(start);
    const startTime = event.allDay ? "00:00"
      : `${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
    return icsContentKey({ title: event.title, date, startTime, durationMinutes: event.durationMinutes });
  }));
  const fresh: T[] = [];
  const alreadyImported: T[] = [];
  const seenInFile = new Set<string>();
  for (const item of items) {
    const contentKey = icsContentKey(item);
    if (knownIds.has(item.icsUid) || knownContent.has(contentKey) || seenInFile.has(item.icsUid)) {
      alreadyImported.push(item);
    } else {
      fresh.push(item);
    }
    seenInFile.add(item.icsUid);
  }
  return { fresh, alreadyImported };
}

/**
 * Per-item import selection for the review modal. Identity-based, not
 * UID-set-based (QA P2): an in-file duplicate pair partitions as one
 * fresh + one already-imported, and exactly the fresh copy stays
 * selected. Marking by UID set deselected BOTH copies.
 */
export function markIcsImportSelection<T extends IcsImportItem>(
  items: T[],
  existing: ExistingForDedupe[],
): Array<{ item: T; alreadyImported: boolean; selected: boolean }> {
  const { alreadyImported } = partitionAlreadyImported(items, existing);
  const already = new Set<T>(alreadyImported);
  return items.map((item) => ({
    item,
    alreadyImported: already.has(item),
    selected: !already.has(item),
  }));
}

function parseProperty(line: string): Property | null {
  // Split on the first colon outside quoted parameter values.
  let inQuotes = false;
  let colon = -1;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') inQuotes = !inQuotes;
    else if (line[i] === ":" && !inQuotes) { colon = i; break; }
  }
  if (colon < 1) return null;
  const [rawName, ...rawParams] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const item of rawParams) {
    const equals = item.indexOf("=");
    if (equals > 0) params[item.slice(0, equals).toUpperCase()] = item.slice(equals + 1).replace(/^"|"$/g, "");
  }
  return { name: rawName.toUpperCase(), params, value: line.slice(colon + 1).trim() };
}

function findProperty(properties: Property[], name: string) { return properties.find((property) => property.name === name); }
function findProperties(properties: Property[], name: string) { return properties.filter((property) => property.name === name); }
function valueOf(properties: Property[], name: string) { return findProperty(properties, name)?.value; }

function parseDate(property: Property): IcsDate | null {
  const raw = property.value.trim();
  const dateOnly = property.params.VALUE?.toUpperCase() === "DATE" || /^\d{8}$/.test(raw);
  const match = dateOnly ? raw.match(/^(\d{4})(\d{2})(\d{2})$/) : raw.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?Z?$/);
  if (!match) return null;
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
  const hour = Number(match[4] || 0); const minute = Number(match[5] || 0); const second = Number(match[6] || 0);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() + 1 !== month || check.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) return null;
  return { year, month, day, hour, minute, second, dateOnly, utc: !dateOnly && raw.endsWith("Z"), timezone: normalizeIcsTimezone(property.params.TZID) };
}

function parseRecurrence(value?: string): Recurrence | null {
  if (!value) return null;
  const fields: Record<string, string> = {};
  for (const part of value.split(";")) {
    const index = part.indexOf("=");
    if (index > 0) fields[part.slice(0, index).toUpperCase()] = part.slice(index + 1);
  }
  const frequency = (fields.FREQ || "").toUpperCase();
  if (!["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(frequency)) {
    throw new Error(`repeats ${frequency.toLowerCase() || "in a way"} Aevia can’t expand yet`);
  }
  const unsupported = Object.keys(fields).filter((key) => !["FREQ", "INTERVAL", "COUNT", "UNTIL", "BYDAY", "BYMONTHDAY", "BYMONTH", "WKST"].includes(key));
  if (unsupported.length || ((frequency === "MONTHLY" || frequency === "YEARLY") && fields.BYDAY)) {
    throw new Error("complex repeating event Aevia can’t expand safely yet");
  }
  const until = fields.UNTIL ? parseDate({ name: "UNTIL", params: {}, value: fields.UNTIL }) ?? undefined : undefined;
  const weekdays = fields.BYDAY?.split(",").map((day) => WEEKDAYS[day.replace(/^[+-]?\d+/, "").toUpperCase()]).filter((day) => day !== undefined);
  const monthDays = fields.BYMONTHDAY?.split(",").map(Number).filter((day) => Number.isInteger(day) && day !== 0 && Math.abs(day) <= 31);
  const months = fields.BYMONTH?.split(",").map(Number).filter((month) => Number.isInteger(month) && month >= 1 && month <= 12);
  return {
    frequency,
    interval: Math.max(1, Math.min(366, Number(fields.INTERVAL) || 1)),
    count: Number(fields.COUNT) > 0 ? Number(fields.COUNT) : undefined,
    until,
    weekdays: weekdays?.length ? weekdays : undefined,
    monthDays: monthDays?.length ? monthDays : undefined,
    months: months?.length ? months : undefined,
  };
}

function expand(
  start: IcsDate,
  rule: Recurrence,
  rangeStart: { year: number; month: number; day: number },
  rangeEnd: { year: number; month: number; day: number },
  budget: number,
): { occurrences: IcsDate[]; iterations: number } {
  const base = Date.UTC(start.year, start.month - 1, start.day);
  const from = Date.UTC(rangeStart.year, rangeStart.month - 1, rangeStart.day);
  const until = Date.UTC(rangeEnd.year, rangeEnd.month - 1, rangeEnd.day);
  // Date-form UNTIL is inclusive of that whole day, not local midnight.
  const maxInstant = rule.until
    ? rule.until.dateOnly
      ? toDate({ ...rule.until, hour: 23, minute: 59, second: 59, dateOnly: false, timezone: start.timezone }).getTime()
      : toDate(rule.until).getTime()
    : Infinity;
  const results: IcsDate[] = [];
  let count = 0;
  let iterations = 0;
  const add = (timestamp: number, matches: boolean) => {
    if (!matches || timestamp < base) return;
    if (rule.count && count >= rule.count) return;
    // Out-of-range occurrences only need counting (for COUNT); converting
    // every historical occurrence through Intl was the 71s freeze.
    if (timestamp < from) {
      if (maxInstant !== Infinity) {
        const day = new Date(timestamp);
        const occurrence = { ...start, year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() };
        if (toDate(occurrence).getTime() > maxInstant) return;
      }
      count += 1;
      return;
    }
    const day = new Date(timestamp);
    const occurrence = { ...start, year: day.getUTCFullYear(), month: day.getUTCMonth() + 1, day: day.getUTCDate() };
    if (toDate(occurrence).getTime() > maxInstant) return;
    count += 1;
    if (timestamp < until) results.push(occurrence);
  };

  if (rule.frequency === "DAILY" || rule.frequency === "WEEKLY") {
    const baseWeekday = new Date(base).getUTCDay();
    const mondayBase = base - ((baseWeekday + 6) % 7) * 86400000;
    for (let dayIndex = 0, time = base; time < until && dayIndex < 200000 && iterations < budget && results.length <= EVENT_LIMIT; dayIndex += 1, time += 86400000) {
      iterations += 1;
      const weekday = new Date(time).getUTCDay();
      const dayOfMonth = new Date(time).getUTCDate();
      const month = new Date(time).getUTCMonth() + 1;
      // RFC 5545: DTSTART is always the first instance, even when it does
      // not match BYDAY, and it counts toward COUNT.
      const matches = time === base || (rule.frequency === "DAILY"
        ? dayIndex % rule.interval === 0
        : Math.floor((time - ((weekday + 6) % 7) * 86400000 - mondayBase) / (7 * 86400000)) % rule.interval === 0 && (rule.weekdays ?? [baseWeekday]).includes(weekday));
      const monthDayMatches = time === base || !rule.monthDays?.length || rule.monthDays.some((raw) => raw < 0 ? new Date(Date.UTC(new Date(time).getUTCFullYear(), month, 0)).getUTCDate() + raw + 1 === dayOfMonth : raw === dayOfMonth);
      add(time, matches && (time === base || !rule.weekdays || rule.frequency === "WEEKLY" || rule.weekdays.includes(weekday)) && (time === base || !rule.months || rule.months.includes(month)) && monthDayMatches);
      if (rule.count && count >= rule.count) break;
    }
    return { occurrences: results, iterations };
  }

  const sortedMonthDays = (year: number, month: number) => {
    const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
    // Chronological order so COUNT is consumed in date order.
    return [...new Set((rule.monthDays ?? [start.day]).map((raw) => raw < 0 ? last + raw + 1 : raw))]
      .filter((day) => day >= 1 && day <= last)
      .sort((a, b) => a - b);
  };

  let year = start.year;
  if (rule.frequency === "YEARLY") {
    for (let yearOffset = 0; yearOffset < 500 && iterations < budget && results.length <= EVENT_LIMIT; yearOffset += rule.interval) {
      const thisYear = start.year + yearOffset;
      for (const thisMonth of [...(rule.months ?? [start.month])].sort((a, b) => a - b)) {
        for (const day of sortedMonthDays(thisYear, thisMonth)) {
          iterations += 1;
          const time = Date.UTC(thisYear, thisMonth - 1, day);
          if (time >= until) return { occurrences: results, iterations };
          add(time, true);
          if (rule.count && count >= rule.count) return { occurrences: results, iterations };
        }
      }
    }
    return { occurrences: results, iterations };
  }
  let month = start.month;
  for (let guard = 0; guard < 5000 && iterations < budget && results.length <= EVENT_LIMIT; guard += 1) {
    iterations += 1;
    const monthOffset = (year - start.year) * 12 + month - start.month;
    if (rule.frequency === "MONTHLY" && monthOffset > 0 && monthOffset % rule.interval !== 0) {
      month += 1; if (month > 12) { month = 1; year += 1; } continue;
    }
    if (rule.months && !rule.months.includes(month)) { month += 1; if (month > 12) { month = 1; year += 1; } continue; }
    for (const day of sortedMonthDays(year, month)) {
      const time = Date.UTC(year, month - 1, day);
      if (time >= until) return { occurrences: results, iterations };
      add(time, true);
      if (rule.count && count >= rule.count) return { occurrences: results, iterations };
    }
    month += 1; if (month > 12) { month = 1; year += 1; }
  }
  return { occurrences: results, iterations };
}

function parseVTimezoneRule(properties: Property[]): VTimezoneRule | null {
  const offsetText = valueOf(properties, "TZOFFSETTO");
  const offsetMatch = offsetText?.match(/^([+-])(\d{2})(\d{2})(\d{2})?$/);
  if (!offsetMatch) return null;
  const offsetMinutes = (offsetMatch[1] === "-" ? -1 : 1) * (Number(offsetMatch[2]) * 60 + Number(offsetMatch[3]));
  const startProperty = findProperty(properties, "DTSTART");
  const start = startProperty ? parseDate(startProperty) : null;
  const rrule = valueOf(properties, "RRULE") ?? "";
  const byMonth = Number(rrule.match(/BYMONTH=(\d{1,2})/)?.[1] ?? start?.month ?? 1);
  const byDay = rrule.match(/BYDAY=([+-]?\d)?(SU|MO|TU|WE|TH|FR|SA)/);
  return {
    offsetMinutes,
    month: Math.min(12, Math.max(1, byMonth)),
    ordinal: byDay?.[1] ? Number(byDay[1]) : 1,
    weekday: byDay ? WEEKDAYS[byDay[2]] : 0,
    hour: start?.hour ?? 0,
    minute: start?.minute ?? 0,
  };
}

function vtimezoneOffsetMinutes(zone: VTimezone, value: IcsDate): number {
  if (!zone.standard || !zone.daylight) return zone.fixedOffsetMinutes ?? 0;
  // Evaluate this year's and neighbours' transitions in local wall time.
  const localMs = Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute, value.second);
  const transitions: Array<{ atMs: number; offsetMinutes: number }> = [];
  for (const year of [value.year - 1, value.year, value.year + 1]) {
    for (const rule of [zone.daylight, zone.standard]) {
      const firstOfMonth = new Date(Date.UTC(year, rule.month - 1, 1));
      let day: number;
      if (rule.ordinal > 0) {
        day = 1 + ((rule.weekday - firstOfMonth.getUTCDay() + 7) % 7) + (rule.ordinal - 1) * 7;
      } else {
        const last = new Date(Date.UTC(year, rule.month, 0));
        day = last.getUTCDate() - ((last.getUTCDay() - rule.weekday + 7) % 7) + (rule.ordinal + 1) * 7;
      }
      transitions.push({ atMs: Date.UTC(year, rule.month - 1, day, rule.hour, rule.minute), offsetMinutes: rule.offsetMinutes });
    }
  }
  transitions.sort((a, b) => a.atMs - b.atMs);
  let offset = zone.standard.offsetMinutes;
  for (const transition of transitions) {
    if (localMs >= transition.atMs) offset = transition.offsetMinutes;
  }
  return offset;
}

function toDate(value: IcsDate): Date {
  if (value.dateOnly) return new Date(value.year, value.month - 1, value.day);
  if (value.utc) return new Date(Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute, value.second));
  if (!value.timezone) return new Date(value.year, value.month - 1, value.day, value.hour, value.minute, value.second);
  const vtimezone = activeVTimezones.get(value.timezone) ??
    [...activeVTimezones.entries()].find(([id]) => normalizeIcsTimezone(id) === value.timezone)?.[1];
  if (vtimezone && !isKnownTimezone(value.timezone)) {
    const offset = vtimezoneOffsetMinutes(vtimezone, value);
    return new Date(Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute, value.second) - offset * 60000);
  }
  try {
    let timestamp = Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute, value.second);
    const desired = timestamp;
    const formatter = timezoneFormatter(value.timezone);
    for (let i = 0; i < 3; i += 1) {
      const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]));
      const represented = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
      timestamp += desired - represented;
    }
    return new Date(timestamp);
  } catch {
    throw new Error(`uses a time zone Aevia can’t read (${value.timezone})`);
  }
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
function timezoneFormatter(timezone: string) {
  let formatter = formatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
    formatterCache.set(timezone, formatter);
  }
  return formatter;
}

function isKnownTimezone(timezone: string): boolean {
  try { new Intl.DateTimeFormat("en-US", { timeZone: timezone }); return true; } catch { return false; }
}

function safeInstant(value: IcsDate): number | null {
  try { return toDate(value).getTime(); } catch { return null; }
}

function validateTimezone(timezone?: string) {
  const normalized = normalizeIcsTimezone(timezone);
  if (!normalized) return;
  if (isKnownTimezone(normalized)) return;
  if (activeVTimezones.has(timezone ?? "") || activeVTimezones.has(normalized)) return;
  throw new Error(`uses a time zone Aevia can’t read (${timezone})`);
}

function parseDuration(value?: string) {
  if (!value) return 0;
  const match = value.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (!match) return 0;
  const seconds = Number(match[5] || 0);
  return Number(match[1] || 0) * 10080 + Number(match[2] || 0) * 1440 + Number(match[3] || 0) * 60 + Number(match[4] || 0) +
    (seconds > 0 ? Math.max(1, Math.round(seconds / 60)) : 0);
}
function addDays(date: { year: number; month: number; day: number }, amount: number) {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + amount));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}
function parseRangeDate(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]); const month = Number(match[2]); const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() + 1 === month && date.getDate() === day ? date : null;
}
function shiftDate(date: IcsDate, amount: number): IcsDate {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + amount));
  return { ...date, year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}
function dateString(date: IcsDate) { return String(date.year).padStart(4, "0") + "-" + String(date.month).padStart(2, "0") + "-" + String(date.day).padStart(2, "0"); }
function localDate(date: Date) { return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0"); }
function unescapeText(value: string) { return value.replace(/\\n/gi, "\n").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\"); }
function inferKind(title: string): IcsImportItem["kind"] {
  const normalized = title.toLowerCase();
  if (/\bfocus\b|\bbreak\b/.test(normalized)) return "focus";
  if (/\btask\b|\bwork on\b|\bdeep work\b|\bwrap up\b/.test(normalized)) return "task";
  return "meeting";
}
