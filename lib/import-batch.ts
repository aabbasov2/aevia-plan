import type { CalendarEvent } from "./types.ts";

/**
 * Import batching for the screenshot (rota photo) import confirm flow.
 * Approved events are tagged with a shared batch id + source label at
 * commit time; undo is a pure selection over that tag, executed by the
 * caller through the store's standard delete paths (deleteEvents for the
 * events, removeTask for tasks the import created and linked).
 */

export const ROTA_PHOTO_IMPORT_SOURCE = "rota-photo import";
export const SYLLABUS_IMPORT_SOURCE = "syllabus import";

/** Deterministic under injected seed/random so tests can pin the format. */
export function createImportBatchId(seed = Date.now(), random = Math.random()): string {
  const time = Math.max(0, Math.floor(seed)).toString(36);
  const rand = Math.floor(Math.abs(random) * 0xffffffff).toString(36);
  return `imp-${time}-${rand}`;
}

export function eventsInImportBatch(events: CalendarEvent[], batchId: string): CalendarEvent[] {
  if (!batchId) return [];
  return events.filter((event) => event.importBatchId === batchId);
}

/**
 * Exactly the batch's events — never neighbours, never other batches —
 * plus the deduped ids of tasks those events link to, so undo removes
 * the import's task-list entries along with their calendar blocks.
 */
export function buildImportUndoPlan(
  events: CalendarEvent[],
  batchId: string,
): { eventIds: string[]; taskIds: string[] } {
  const batch = eventsInImportBatch(events, batchId);
  return {
    eventIds: batch.map((event) => event.id),
    taskIds: [...new Set(batch.flatMap((event) => (event.taskId ? [event.taskId] : [])))],
  };
}
