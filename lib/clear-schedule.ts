import type { CalendarEvent, Task } from "./types.ts";

/**
 * Bulk-clear support for the assistant ("clear my whole schedule and
 * delete the tasks"). Two pieces, both pure:
 *
 * - detectBulkClear: deterministic classifier for bulk destructive
 *   requests, run before the model so the common phrasings never
 *   depend on model mood. Returns the date scope (YYYY-MM-DD,
 *   inclusive) or null when the message is not a bulk clear.
 * - buildClearProposal: computes exactly what a clear would remove
 *   in a range. It performs NO writes — the panel shows this as an
 *   approve-before-apply proposal and only the approve handler may
 *   call the store's removeTask/deleteEvents (the same paths manual
 *   deletes use, Google tombstones included).
 *
 * Scope rules (widest safe subset):
 * - Events: non-cancelled events starting in range, except lunch
 *   placeholders (Aevia regenerates them automatically).
 * - Tasks: any task with a deadline in range or at least one event
 *   in range. Tasks outside the range are never touched.
 * - Events belonging to an in-scope task are removed together with
 *   that task (removeTask); the remaining in-scope events are
 *   standalone and go through deleteEvents.
 * Single-item deletes ("delete the dentist appointment") are NOT
 * matched here — they stay a documented boundary for a later pass.
 */

export type ClearScope = { start: string; end: string };

function dateString(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function addDays(dateStr: string, days: number) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return dateString(date);
}

function mondayOfWeek(dateStr: string) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return dateString(date);
}

const CLEAR_VERB = /\b(clear|delete|remove|wipe|empty|cancel)\b/;
const BULK_WORD = /\b(all|whole|entire|everything)\b/;
const CLEAR_TARGET = /\b(schedule|calendar|tasks?|events?|meetings?|plans?|day|week|month)\b/;

export function detectBulkClear(message: string, today: string): ClearScope | null {
  const text = ` ${message.toLowerCase()} `;
  if (!CLEAR_VERB.test(text)) return null;
  if (!CLEAR_TARGET.test(text)) return null;
  // Bulk marker required: an explicit all/whole/everything, or the
  // possessive whole-object phrasing ("clear my schedule"). Without
  // one this is a single-item request, which this pass does not take.
  const possessiveWhole = /\bmy\s+(whole\s+|entire\s+)?(schedule|calendar)\b/.test(text);
  if (!BULK_WORD.test(text) && !possessiveWhole) return null;

  if (/\btoday\b/.test(text)) return { start: today, end: today };
  if (/\btomorrow\b/.test(text)) {
    const tomorrow = addDays(today, 1);
    return { start: tomorrow, end: tomorrow };
  }
  if (/\bnext week\b/.test(text)) {
    const monday = addDays(mondayOfWeek(today), 7);
    return { start: monday, end: addDays(monday, 6) };
  }
  if (/\bthis week\b/.test(text)) {
    const monday = mondayOfWeek(today);
    return { start: monday, end: addDays(monday, 6) };
  }
  if (/\bnext month\b/.test(text)) {
    const [year, month] = today.split("-").map(Number);
    const first = new Date(Date.UTC(year, month, 1));
    const last = new Date(Date.UTC(year, month + 1, 0));
    return { start: dateString(first), end: dateString(last) };
  }
  if (/\bthis month\b/.test(text)) {
    const [year, month] = today.split("-").map(Number);
    const first = new Date(Date.UTC(year, month - 1, 1));
    const last = new Date(Date.UTC(year, month, 0));
    return { start: dateString(first), end: dateString(last) };
  }
  // "Whole schedule / everything": today through the widest window
  // the command route allows for a single request (92 days).
  return { start: today, end: addDays(today, 92) };
}

export type ClearProposal = {
  /** Tasks in scope; removed via removeTask (their events go with them). */
  tasks: Task[];
  /** Standalone events in scope; removed via deleteEvents. */
  events: CalendarEvent[];
  /** Events in scope that belong to an in-scope task (display only). */
  taskEvents: CalendarEvent[];
  taskIds: string[];
  eventIds: string[];
  /** Distinct things the user is approving the removal of. */
  totalCount: number;
};

export function buildClearProposal(
  tasks: Task[],
  events: CalendarEvent[],
  start: Date,
  end: Date,
): ClearProposal {
  const inRange = (iso: string) => {
    const at = new Date(iso).getTime();
    return Number.isFinite(at) && at >= start.getTime() && at < end.getTime();
  };
  const rangeEvents = events.filter(
    (event) => !event.cancelled && event.kind !== "lunch" && inRange(event.start),
  );
  const eventTaskIds = new Set(
    rangeEvents.map((event) => event.taskId).filter((id): id is string => Boolean(id)),
  );
  const scopedTasks = tasks.filter(
    (task) => eventTaskIds.has(task.id) || (task.deadline ? inRange(task.deadline) : false),
  );
  const taskIds = scopedTasks.map((task) => task.id);
  const taskIdSet = new Set(taskIds);
  const taskEvents = rangeEvents.filter((event) => event.taskId && taskIdSet.has(event.taskId));
  const standaloneEvents = rangeEvents.filter(
    (event) => !(event.taskId && taskIdSet.has(event.taskId)),
  );
  return {
    tasks: scopedTasks,
    events: standaloneEvents,
    taskEvents,
    taskIds,
    eventIds: standaloneEvents.map((event) => event.id),
    totalCount: scopedTasks.length + standaloneEvents.length,
  };
}
