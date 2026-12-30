import type { CalendarEvent, Commitment, CommitmentCadence, ProjectKey, Recurrence, Task } from "./types";

/**
 * Keep every workspace write inside the bounds the database enforces
 * (titles 1–300 chars, event duration 1–10080, assistant content 1–2000,
 * project/kind allowlists). One out-of-bounds row otherwise fails the
 * whole workspace sync RPC, silently stopping cloud sync for every edit
 * (sync-poison class, inventory item 28). Sanitising happens at create/
 * update boundaries AND on load, so already-poisoned local/cloud rows are
 * repaired instead of white-screening or re-poisoning the next save.
 */

const PROJECTS: ProjectKey[] = ["personal", "university", "work", "aevia", "travel"];
const EVENT_KINDS: CalendarEvent["kind"][] = ["meeting", "focus", "personal", "task", "lunch"];

function clampMinutes(value: number, min: number, max: number, fallback: number): number {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded) || rounded <= 0) return fallback;
  return Math.min(max, Math.max(min, rounded));
}

function cleanTitle(value: unknown, fallback: string): string {
  const title = typeof value === "string" ? value.trim().slice(0, 300) : "";
  return title || fallback;
}

function cleanProject(value: unknown): ProjectKey {
  return PROJECTS.includes(value as ProjectKey) ? (value as ProjectKey) : "personal";
}

function cleanColorIndex(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return Math.min(6, Math.max(1, Math.round(value)));
}

function validDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Normalise a task recurrence, filling the day fields the create modal
 * never sets: weekly.day is a JS weekday (0 = Sunday, matching
 * CalendarEventRecurrence.daysOfWeek), monthly.dayOfMonth is 1–31 and is
 * clamped to the month length when an occurrence is computed.
 */
export function normalizeRecurrence(recurrence: Recurrence | undefined, anchor?: Date | null): Recurrence {
  const base = anchor && Number.isFinite(anchor.getTime()) ? anchor : new Date();
  switch (recurrence?.kind) {
    case "daily":
      return { kind: "daily" };
    case "weekly": {
      const day = typeof recurrence.day === "number" && Number.isFinite(recurrence.day)
        ? Math.min(6, Math.max(0, Math.round(recurrence.day)))
        : base.getDay();
      return { kind: "weekly", day };
    }
    case "monthly": {
      const dayOfMonth = typeof recurrence.dayOfMonth === "number" && Number.isFinite(recurrence.dayOfMonth)
        ? Math.min(31, Math.max(1, Math.round(recurrence.dayOfMonth)))
        : base.getDate();
      return { kind: "monthly", dayOfMonth };
    }
    case "monthly-first-week":
      return { kind: "monthly-first-week" };
    default:
      return { kind: "none" };
  }
}

export function sanitizeTaskInput<T extends Partial<Omit<Task, "id">>>(input: T): T {
  const next: T = { ...input };
  if (typeof next.title === "string") next.title = cleanTitle(next.title, "Untitled task");
  if (next.durationMinutes !== undefined) {
    next.durationMinutes = clampMinutes(next.durationMinutes, 5, 480, 60);
  }
  if (next.focusBlockMinutes !== undefined) {
    next.focusBlockMinutes = clampMinutes(next.focusBlockMinutes, 5, 120, 60);
  }
  if (next.focusedMs !== undefined) {
    // Logged focus time is additive history, not user input: keep any
    // sane positive total (bounded at a year of milliseconds), drop
    // corrupt values instead of letting them render as negative time.
    next.focusedMs = typeof next.focusedMs === "number" && Number.isFinite(next.focusedMs) && next.focusedMs > 0
      ? Math.min(Math.round(next.focusedMs), 31_536_000_000)
      : undefined;
  }
  if (next.project !== undefined) next.project = cleanProject(next.project);
  if (next.colorIndex !== undefined) next.colorIndex = cleanColorIndex(next.colorIndex);
  if (next.deadline !== undefined && !validDate(next.deadline)) next.deadline = undefined;
  if (typeof next.notes === "string") next.notes = next.notes.slice(0, 10_000);
  if (next.recurrence !== undefined) {
    next.recurrence = normalizeRecurrence(next.recurrence, validDate(next.deadline));
  }
  return next;
}

/**
 * Event duration bound, aligned with migration 202612300005 (DB check
 * 1–10080 = 7 days), the ICS importer and the Google sync layer. The old
 * 1440 client clamp truncated multi-day Google/ICS events to one day
 * locally and a later push overwrote Google with the truncated duration
 * (wave-2 QA P1 #2). Deploy order: migration 005 BEFORE this code, or
 * whole-workspace saves fail the old 1440 check. Sane caps elsewhere are
 * unchanged (task duration 5–480, focus block 5–120, AI-extracted events
 * capped in lib/ai-parse.ts).
 */
export const MAX_EVENT_DURATION_MINUTES = 10080;

export function sanitizeEventInput<T extends Partial<Omit<CalendarEvent, "id">>>(input: T): T {
  const next: T = { ...input };
  if (typeof next.title === "string") next.title = cleanTitle(next.title, "Untitled event");
  if (next.durationMinutes !== undefined) {
    next.durationMinutes = clampMinutes(next.durationMinutes, 1, MAX_EVENT_DURATION_MINUTES, 60);
  }
  if (next.kind !== undefined && !EVENT_KINDS.includes(next.kind)) next.kind = "personal";
  if (next.project !== undefined) next.project = cleanProject(next.project);
  if (next.origin !== undefined && next.origin !== "user" && next.origin !== "aevia") next.origin = undefined;
  if (next.colorIndex !== undefined) next.colorIndex = cleanColorIndex(next.colorIndex);
  return next;
}

export function normalizeCadence(cadence: CommitmentCadence | undefined): CommitmentCadence {
  const clamp = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isFinite(value)
      ? Math.min(max, Math.max(min, Math.round(value)))
      : fallback;
  switch (cadence?.kind) {
    case "daily":
      return { kind: "daily" };
    case "weekly":
      return { kind: "weekly", day: clamp(cadence.day, 0, 6, 0) };
    case "monthly":
      return { kind: "monthly", dayOfMonth: clamp(cadence.dayOfMonth, 1, 31, 1) };
    case "monthly-first-week":
      return { kind: "monthly-first-week" };
    case "quarterly":
      return { kind: "quarterly", month: clamp(cadence.month, 0, 2, 0), day: clamp(cadence.day, 1, 31, 1) };
    case "yearly":
      return { kind: "yearly", month: clamp(cadence.month, 0, 11, 0), day: clamp(cadence.day, 1, 31, 1) };
    default:
      return { kind: "monthly", dayOfMonth: 1 };
  }
}

export function sanitizeCommitmentInput<T extends Partial<Omit<Commitment, "id">>>(input: T): T {
  const next: T = { ...input };
  if (typeof next.title === "string") next.title = cleanTitle(next.title, "Untitled commitment");
  if (next.estimatedMinutes !== undefined) {
    next.estimatedMinutes = clampMinutes(next.estimatedMinutes, 5, 480, 60);
  }
  if (next.project !== undefined) next.project = cleanProject(next.project);
  if (next.colorIndex !== undefined) next.colorIndex = cleanColorIndex(next.colorIndex);
  if (typeof next.notes === "string") next.notes = next.notes.slice(0, 10_000);
  if (next.cadence !== undefined) next.cadence = normalizeCadence(next.cadence);
  return next;
}

/** Assistant messages are capped at 2000 chars by the DB check. */
export function sanitizeAssistantContent(content: string): string {
  return content.trim().slice(0, 2000);
}

export function sanitizeInboxTitle(title: string): string {
  return cleanTitle(title, "Untitled item");
}

/** Captured thoughts are capped at 10000 chars by the DB check. */
export function sanitizeThoughtText(text: string): string {
  return text.trim().slice(0, 10_000);
}

type Loose = Record<string, unknown>;

function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function hasId(item: unknown): item is Loose & { id: string } {
  return Boolean(item) && typeof item === "object" && typeof (item as Loose).id === "string" && (item as Loose).id !== "";
}

/**
 * Repair workspace lists arriving from local storage or the cloud: drop
 * rows that cannot be rendered/synced (no id, unparseable event start,
 * empty message), clamp the rest into DB bounds, and dedupe ids so one
 * bad row never blocks or white-screens the whole workspace.
 */
export function sanitizeLoadedWorkspaceLists(input: {
  tasks?: unknown;
  events?: unknown;
  commitments?: unknown;
  assistantMessages?: unknown;
  inboxItems?: unknown;
  capturedDistractions?: unknown;
}) {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

  const tasks = dedupeById(list(input.tasks).filter(hasId).map((raw) => {
    const task = sanitizeTaskInput(raw as Partial<Omit<Task, "id">>);
    return {
      ...task,
      id: raw.id,
      title: cleanTitle(task.title, "Untitled task"),
      durationMinutes: clampMinutes(task.durationMinutes ?? 60, 5, 480, 60),
      recurrence: normalizeRecurrence(task.recurrence, validDate(task.deadline)),
      project: cleanProject(task.project),
    } as Task;
  }));

  const events = dedupeById(list(input.events).filter(hasId)
    .filter((raw) => validDate((raw as Loose).start))
    .map((raw) => {
      const event = sanitizeEventInput(raw as Partial<Omit<CalendarEvent, "id">>);
      return {
        ...event,
        id: raw.id,
        title: cleanTitle(event.title, "Untitled event"),
        durationMinutes: clampMinutes(event.durationMinutes ?? 60, 1, MAX_EVENT_DURATION_MINUTES, 60),
        kind: EVENT_KINDS.includes(event.kind as CalendarEvent["kind"]) ? event.kind : "personal",
      } as CalendarEvent;
    }));

  const commitments = dedupeById(list(input.commitments).filter(hasId).map((raw) => {
    const commitment = sanitizeCommitmentInput(raw as Partial<Omit<Commitment, "id">>);
    return {
      ...commitment,
      id: raw.id,
      title: cleanTitle(commitment.title, "Untitled commitment"),
      cadence: normalizeCadence(commitment.cadence),
      project: cleanProject(commitment.project),
    } as Commitment;
  }));

  const assistantMessages = dedupeById(list(input.assistantMessages).filter(hasId)
    .map((raw) => ({
      ...(raw as Loose),
      id: raw.id,
      role: (raw as Loose).role === "assistant" ? "assistant" as const : "user" as const,
      content: sanitizeAssistantContent(typeof (raw as Loose).content === "string" ? (raw as Loose).content as string : ""),
      createdAt: typeof (raw as Loose).createdAt === "number" ? (raw as Loose).createdAt as number : 0,
    }))
    .filter((message) => message.content.length > 0));

  const inboxItems = dedupeById(list(input.inboxItems).filter(hasId).map((raw) => ({
    ...(raw as Loose),
    id: raw.id,
    title: sanitizeInboxTitle(typeof (raw as Loose).title === "string" ? (raw as Loose).title as string : ""),
    snippet: typeof (raw as Loose).snippet === "string" ? ((raw as Loose).snippet as string).slice(0, 2000) : undefined,
  })));

  const capturedDistractions = dedupeById(list(input.capturedDistractions).filter(hasId)
    .map((raw) => ({
      ...(raw as Loose),
      id: raw.id,
      text: sanitizeThoughtText(typeof (raw as Loose).text === "string" ? (raw as Loose).text as string : ""),
    }))
    .filter((thought) => thought.text.length > 0));

  return { tasks, events, commitments, assistantMessages, inboxItems, capturedDistractions };
}

function firstBusinessDay(year: number, month: number): Date {
  const day = new Date(year, month, 1);
  while (day.getDay() === 0 || day.getDay() === 6) day.setDate(day.getDate() + 1);
  return day;
}

function clampedDate(year: number, month: number, dayOfMonth: number, hours: number, minutes: number): Date {
  const lastDay = new Date(year, month + 1, 0).getDate();
  return new Date(year, month, Math.min(dayOfMonth, lastDay), hours, minutes, 0, 0);
}

/**
 * Next deadline for a recurring task being completed at `now`. Anchored on
 * the current deadline (or now when there is none) and advanced until it
 * is strictly in the future, so completing late never spawns an already-
 * overdue occurrence. Monthly anchors keep their day-of-month across
 * short months (31 Jan → 28 Feb → 31 Mar). Returns null for "none".
 */
export function nextRecurrenceDeadline(
  task: Pick<Task, "recurrence" | "deadline">,
  now = new Date(),
): Date | null {
  const recurrence = normalizeRecurrence(task.recurrence, validDate(task.deadline));
  if (recurrence.kind === "none") return null;
  const base = validDate(task.deadline) ?? now;
  const hours = base.getHours();
  const minutes = base.getMinutes();
  let candidate: Date;
  switch (recurrence.kind) {
    case "daily": {
      candidate = new Date(base);
      candidate.setDate(candidate.getDate() + 1);
      while (candidate <= now) candidate.setDate(candidate.getDate() + 1);
      return candidate;
    }
    case "weekly": {
      candidate = new Date(base);
      do { candidate.setDate(candidate.getDate() + 1); } while (candidate.getDay() !== recurrence.day);
      while (candidate <= now) candidate.setDate(candidate.getDate() + 7);
      return candidate;
    }
    case "monthly": {
      // Absolute month index avoids year-boundary drift.
      let monthIndex = base.getFullYear() * 12 + base.getMonth() + 1;
      const build = () => clampedDate(Math.floor(monthIndex / 12), monthIndex % 12, recurrence.dayOfMonth!, hours, minutes);
      candidate = build();
      while (candidate <= now) { monthIndex += 1; candidate = build(); }
      return candidate;
    }
    case "monthly-first-week": {
      let monthIndex = base.getFullYear() * 12 + base.getMonth() + 1;
      const build = () => {
        const day = firstBusinessDay(Math.floor(monthIndex / 12), monthIndex % 12);
        day.setHours(hours, minutes, 0, 0);
        return day;
      };
      candidate = build();
      while (candidate <= now) { monthIndex += 1; candidate = build(); }
      return candidate;
    }
  }
}

/**
 * Due date (17:00 local) of the first commitment occurrence on or after
 * `from`'s calendar day. Unlike lib/commitments nextDue, an occurrence
 * due today is returned as today (weekly/monthly-first-week included),
 * so materialised tasks appear on their due day.
 */
export function nextCommitmentOccurrence(cadenceInput: CommitmentCadence, from = new Date()): Date {
  const cadence = normalizeCadence(cadenceInput);
  const today = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const at17 = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 17, 0, 0, 0);
  switch (cadence.kind) {
    case "daily":
      return at17(today);
    case "weekly": {
      // Commitment weekly day is Monday-based (0 = Mon .. 6 = Sun).
      const jsDay = (today.getDay() + 6) % 7;
      const delta = (cadence.day - jsDay + 7) % 7;
      const day = new Date(today);
      day.setDate(day.getDate() + delta);
      return at17(day);
    }
    case "monthly": {
      let candidate = clampedDate(today.getFullYear(), today.getMonth(), cadence.dayOfMonth, 17, 0);
      if (candidate < at17(today)) {
        candidate = clampedDate(today.getFullYear(), today.getMonth() + 1, cadence.dayOfMonth, 17, 0);
      }
      return candidate;
    }
    case "monthly-first-week": {
      let day = firstBusinessDay(today.getFullYear(), today.getMonth());
      if (day < today) day = firstBusinessDay(today.getFullYear(), today.getMonth() + 1);
      return at17(day);
    }
    case "quarterly": {
      for (let year = today.getFullYear(); year <= today.getFullYear() + 1; year += 1) {
        for (const quarterStart of [0, 3, 6, 9]) {
          const candidate = clampedDate(year, quarterStart + cadence.month, cadence.day, 17, 0);
          if (candidate >= at17(today)) return candidate;
        }
      }
      return at17(today);
    }
    case "yearly": {
      let candidate = clampedDate(today.getFullYear(), cadence.month, cadence.day, 17, 0);
      if (candidate < at17(today)) candidate = clampedDate(today.getFullYear() + 1, cadence.month, cadence.day, 17, 0);
      return candidate;
    }
  }
}

export type ScheduleAtPlan = {
  ok: boolean;
  blockMinutes: number;
  remainderMinutes: number;
  reason?: "invalid-start" | "past" | "after-deadline" | "overlap" | "already-scheduled" | "completed" | "not-found";
  conflictTitle?: string;
  message: string;
};

/**
 * Validate an explicit "schedule at" request instead of silently placing
 * a partial/past/overlapping block. The placed block is capped at
 * maxBlockMinutes (and at the deadline); the remainder is reported so the
 * caller can auto-schedule it and state the outcome honestly.
 */
export function planScheduleAt(input: {
  startIso: string;
  now: Date;
  deadline?: string;
  durationMinutes: number;
  alreadyScheduledMinutes: number;
  maxBlockMinutes: number;
  busy: Array<{ startMs: number; endMs: number; title: string }>;
}): ScheduleAtPlan {
  const remaining = Math.max(0, input.durationMinutes - input.alreadyScheduledMinutes);
  const fail = (reason: ScheduleAtPlan["reason"], message: string, conflictTitle?: string): ScheduleAtPlan =>
    ({ ok: false, blockMinutes: 0, remainderMinutes: remaining, reason, message, conflictTitle });
  if (remaining <= 0) return fail("already-scheduled", "This task is already fully scheduled.");
  const start = validDate(input.startIso);
  if (!start) return fail("invalid-start", "That start time isn’t a valid date.");
  if (start.getTime() < input.now.getTime()) return fail("past", "That start time is in the past — pick a future time.");
  const deadline = validDate(input.deadline);
  if (deadline && start >= deadline) return fail("after-deadline", "That start time is after the task deadline.");
  let blockMinutes = Math.min(remaining, input.maxBlockMinutes);
  if (deadline) {
    blockMinutes = Math.min(blockMinutes, Math.floor((deadline.getTime() - start.getTime()) / 60_000));
  }
  if (blockMinutes <= 0) return fail("after-deadline", "There is no room before the task deadline at that time.");
  const endMs = start.getTime() + blockMinutes * 60_000;
  const conflict = input.busy.find((interval) => start.getTime() < interval.endMs && endMs > interval.startMs);
  if (conflict) return fail("overlap", `That time overlaps “${conflict.title}”.`, conflict.title);
  const remainderMinutes = remaining - blockMinutes;
  return {
    ok: true,
    blockMinutes,
    remainderMinutes,
    message: remainderMinutes > 0
      ? `Placed ${blockMinutes}m at the requested time; ${remainderMinutes}m still needs a slot.`
      : `Placed ${blockMinutes}m at the requested time.`,
  };
}

/**
 * Deterministic id for a spawned recurrence occurrence, so completing
 * twice (or in two tabs) cannot duplicate the series and reopening the
 * parent can find and withdraw the spawn.
 */
export function deterministicSpawnId(parentId: string, occurrenceIso: string): string {
  const seed = `${parentId}:${occurrenceIso}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i += 1) {
    h1 = Math.imul(h1 ^ seed.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ seed.charCodeAt(seed.length - 1 - i), 0x85ebca6b) >>> 0;
  }
  const hex = (value: number, length: number) => (value >>> 0).toString(16).padStart(8, "0").slice(0, length);
  return `${hex(h1, 8)}-${hex(h2, 4)}-4${hex(h1 ^ h2, 3)}-a${hex(h2 ^ 0x9e3779b9, 3)}-${hex(h1, 8)}${hex(h2, 4)}`;
}

/**
 * Commitment occurrences to withdraw when a completed occurrence is
 * reopened: every still-pending materialised occurrence of the same
 * commitment dated after the reopened one. Completing created the next
 * occurrence; reopening without withdrawing it left two pending and the
 * pile-up grew on every complete/reopen cycle (wave-2 QA P2). Pure so
 * the store rule is unit-testable.
 */
export function commitmentOccurrencesToWithdraw<T extends {
  id: string; commitmentId?: string; commitmentOccurrence?: string; completed?: boolean;
}>(tasks: T[], reopened: T): T[] {
  if (!reopened.commitmentId || !reopened.commitmentOccurrence) return [];
  const reopenedMs = Date.parse(reopened.commitmentOccurrence);
  return tasks.filter((task) =>
    task.id !== reopened.id &&
    task.commitmentId === reopened.commitmentId &&
    !task.completed &&
    task.commitmentOccurrence !== undefined &&
    Date.parse(task.commitmentOccurrence) > reopenedMs);
}
