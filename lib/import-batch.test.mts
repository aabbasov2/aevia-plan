import assert from "node:assert/strict";
import test from "node:test";
import {
  buildImportUndoPlan,
  createImportBatchId,
  eventsInImportBatch,
  ROTA_PHOTO_IMPORT_SOURCE,
} from "./import-batch.ts";
import type { CalendarEvent } from "./types.ts";

function fakeEvent(partial: Partial<CalendarEvent> & { id: string }): CalendarEvent {
  return {
    title: "Event",
    start: "2026-12-31T09:00:00.000Z",
    durationMinutes: 60,
    kind: "meeting",
    ...partial,
  } as CalendarEvent;
}

test("batch id: stable format under injected seed, distinct across seeds", () => {
  assert.match(createImportBatchId(1735689600000, 0.5), /^imp-[0-9a-z]+-[0-9a-z]+$/);
  assert.equal(createImportBatchId(1735689600000, 0.5), createImportBatchId(1735689600000, 0.5));
  assert.notEqual(createImportBatchId(1735689600000, 0.5), createImportBatchId(1735689600001, 0.5));
  assert.notEqual(createImportBatchId(1735689600000, 0.5), createImportBatchId(1735689600000, 0.6));
  assert.equal(ROTA_PHOTO_IMPORT_SOURCE, "rota-photo import");
});

test("undo plan removes exactly the batch — neighbours and other batches untouched", () => {
  const events = [
    fakeEvent({ id: "a1", importBatchId: "imp-1", importSource: ROTA_PHOTO_IMPORT_SOURCE, taskId: "t1" }),
    fakeEvent({ id: "a2", importBatchId: "imp-1", importSource: ROTA_PHOTO_IMPORT_SOURCE }),
    fakeEvent({ id: "a3", importBatchId: "imp-1", importSource: ROTA_PHOTO_IMPORT_SOURCE, taskId: "t1" }),
    fakeEvent({ id: "b1", importBatchId: "imp-2", importSource: ROTA_PHOTO_IMPORT_SOURCE, taskId: "t9" }),
    fakeEvent({ id: "c1" }),
    fakeEvent({ id: "c2", importSource: "manual" }),
  ];
  assert.deepEqual(eventsInImportBatch(events, "imp-1").map((event) => event.id), ["a1", "a2", "a3"]);
  const plan = buildImportUndoPlan(events, "imp-1");
  assert.deepEqual(plan.eventIds, ["a1", "a2", "a3"]);
  assert.deepEqual(plan.taskIds, ["t1"], "linked task ids are deduped");
  assert.deepEqual(buildImportUndoPlan(events, "imp-2"), { eventIds: ["b1"], taskIds: ["t9"] });
});

test("undo plan: unknown or empty batch id selects nothing", () => {
  const events = [fakeEvent({ id: "a1", importBatchId: "imp-1" })];
  assert.deepEqual(buildImportUndoPlan(events, "imp-nope"), { eventIds: [], taskIds: [] });
  assert.deepEqual(buildImportUndoPlan(events, ""), { eventIds: [], taskIds: [] });
  assert.deepEqual(eventsInImportBatch(events, ""), []);
});
