import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildClearProposal, detectBulkClear } from "./clear-schedule.ts";
import type { CalendarEvent, Task } from "./types.ts";

// Bug (Aziz live test 30 Dec 2026): "Can you clear my whole schedule
// and delete the tasks?" got a flat refusal — the assistant had no
// delete capability at all. The fix is a clear_schedule proposal:
// deterministic detection, an exact pure proposal of what would be
// removed, and writes ONLY in the panel's approve handler through
// the store's manual-delete paths.

const TODAY = "2026-12-30"; // a Wednesday

test("detector matches Aziz's exact request with the whole-schedule scope", () => {
  const scope = detectBulkClear("Can you clear my whole schedule and delete the tasks?", TODAY);
  assert.deepEqual(scope, { start: "2026-12-30", end: "2027-04-01" });
});

test("detector resolves named periods", () => {
  assert.deepEqual(detectBulkClear("delete all my tasks today", TODAY), { start: TODAY, end: TODAY });
  assert.deepEqual(detectBulkClear("clear everything this week", TODAY), { start: "2026-12-28", end: "2027-01-03" });
  assert.deepEqual(detectBulkClear("remove all events next week", TODAY), { start: "2027-01-04", end: "2027-01-10" });
  assert.deepEqual(detectBulkClear("wipe my whole calendar this month", TODAY), { start: "2026-12-01", end: "2026-12-31" });
});

test("detector rejects single-item and non-destructive requests", () => {
  assert.equal(detectBulkClear("delete the dentist appointment on Friday", TODAY), null);
  assert.equal(detectBulkClear("remove the meeting at 3pm", TODAY), null);
  assert.equal(detectBulkClear("clear my head and plan my week", TODAY), null);
  assert.equal(detectBulkClear("plan all my tasks this week", TODAY), null);
  assert.equal(detectBulkClear("summarize everything today", TODAY), null);
  assert.equal(detectBulkClear("delete all distractions from my mind", TODAY), null);
});

const task = (id: string, overrides: Partial<Task> = {}): Task => ({
  id, title: `Task ${id}`, durationMinutes: 60, recurrence: { kind: "none" }, project: "work",
  ...overrides,
});
const event = (id: string, overrides: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, title: `Event ${id}`, start: "2026-12-30T10:00:00.000Z", durationMinutes: 60,
  kind: "meeting", origin: "user",
  ...overrides,
} as CalendarEvent);

const START = new Date("2026-12-28T00:00:00");
const END = new Date("2027-01-04T00:00:00");

test("proposal scopes tasks by deadline or scheduled block, events by range", () => {
  const tasks = [
    task("t-deadline", { deadline: "2026-12-31T17:00:00.000Z" }),
    task("t-block", {}), // no deadline, but has a block in range
    task("t-outside", { deadline: "2027-02-01T17:00:00.000Z" }),
  ];
  const events = [
    event("e-block", { taskId: "t-block", kind: "task", start: "2026-12-30T09:00:00.000Z" }),
    event("e-meeting", { start: "2027-01-02T12:00:00.000Z" }),
    event("e-outside", { start: "2027-01-10T12:00:00.000Z" }),
    event("e-cancelled", { cancelled: true }),
    event("e-lunch", { kind: "lunch", start: "2026-12-30T12:00:00.000Z" }),
  ];
  const proposal = buildClearProposal(tasks, events, START, END);
  assert.deepEqual(proposal.taskIds.sort(), ["t-block", "t-deadline"]);
  assert.deepEqual(proposal.eventIds, ["e-meeting"]); // standalone only
  assert.deepEqual(proposal.taskEvents.map((e) => e.id), ["e-block"]); // goes with its task
  assert.equal(proposal.totalCount, 3);
});

test("proposal building is pure: inputs are not mutated", () => {
  const tasks = [task("t1", { deadline: "2026-12-31T00:00:00.000Z" })];
  const events = [event("e1")];
  const tasksBefore = JSON.stringify(tasks);
  const eventsBefore = JSON.stringify(events);
  buildClearProposal(tasks, events, START, END);
  assert.equal(JSON.stringify(tasks), tasksBefore);
  assert.equal(JSON.stringify(events), eventsBefore);
});

test("route classifies bulk clear before consuming quota and never deletes server-side", () => {
  const route = readFileSync(new URL("../app/api/ai/interpret-command/route.ts", import.meta.url), "utf8");
  const detectAt = route.indexOf("detectBulkClear(");
  const reserveAt = route.indexOf("reserveAiCall(");
  assert.ok(detectAt > -1 && reserveAt > detectAt, "deterministic clear detection runs before reserveAiCall");
  assert.match(route, /intent: "clear_schedule"/);
});

test("panel writes only inside the approve handler, via the manual-delete store paths", () => {
  const panel = readFileSync(new URL("../components/aevia/TodayCommandPanel.tsx", import.meta.url), "utf8");
  const removeCalls = [...panel.matchAll(/removeTask\(/g)].length;
  const deleteCalls = [...panel.matchAll(/deleteEvents\(/g)].length;
  assert.equal(removeCalls, 1, "removeTask may only be called from applyClearPreview");
  assert.equal(deleteCalls, 1, "deleteEvents may only be called from applyClearPreview");
  const applyAt = panel.indexOf("function applyClearPreview()");
  assert.ok(panel.indexOf("removeTask(taskId)") > applyAt);
  assert.ok(panel.indexOf("deleteEvents(proposal.eventIds)") > applyAt);
  // Staleness guard: a changed schedule rebuilds the proposal instead of deleting.
  assert.match(panel, /clearPreview\.snapshotKey !== scheduleSnapshotKey\(\)/);
});
