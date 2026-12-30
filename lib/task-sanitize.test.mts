import { test } from "node:test";
import assert from "node:assert/strict";
import { sanitizeTaskInput } from "./task-sanitize.ts";

test("zero, negative and non-finite durations fall back instead of poisoning sync", () => {
  assert.equal(sanitizeTaskInput({ durationMinutes: 0 }).durationMinutes, 60);
  assert.equal(sanitizeTaskInput({ durationMinutes: -30 }).durationMinutes, 60);
  assert.equal(sanitizeTaskInput({ durationMinutes: Number.NaN }).durationMinutes, 60);
});

test("fractional and oversized durations are rounded and clamped to 5–480", () => {
  assert.equal(sanitizeTaskInput({ durationMinutes: 45.5 }).durationMinutes, 46);
  assert.equal(sanitizeTaskInput({ durationMinutes: 100000 }).durationMinutes, 480);
  assert.equal(sanitizeTaskInput({ durationMinutes: 2 }).durationMinutes, 5);
});

test("titles are trimmed and capped at the 300-char database limit", () => {
  assert.equal(sanitizeTaskInput({ title: "  Gym  " }).title, "Gym");
  assert.equal(sanitizeTaskInput({ title: "x".repeat(301) }).title?.length, 300);
});

test("focus blocks clamp to 5–120 and valid input is unchanged", () => {
  assert.equal(sanitizeTaskInput({ focusBlockMinutes: 999 }).focusBlockMinutes, 120);
  const valid = { title: "Essay", durationMinutes: 90, focusBlockMinutes: 45 };
  assert.deepEqual(sanitizeTaskInput(valid), valid);
  assert.deepEqual(sanitizeTaskInput({}), {});
});

import {
  deterministicSpawnId,
  nextCommitmentOccurrence,
  nextRecurrenceDeadline,
  normalizeRecurrence,
  planScheduleAt,
  sanitizeAssistantContent,
  sanitizeCommitmentInput,
  sanitizeEventInput,
  sanitizeLoadedWorkspaceLists,
} from "./task-sanitize.ts";

test("blank titles, bad projects and invalid deadlines cannot poison sync", () => {
  const task = sanitizeTaskInput({ title: "   ", project: "nope" as never, deadline: "not-a-date", colorIndex: 99 });
  assert.equal(task.title, "Untitled task");
  assert.equal(task.project, "personal");
  assert.equal(task.deadline, undefined);
  assert.equal(task.colorIndex, 6);
});

test("event and commitment inputs clamp to database bounds", () => {
  const event = sanitizeEventInput({ title: "x".repeat(400), durationMinutes: 60 * 72, kind: "bogus" as never });
  assert.equal(event.title?.length, 300);
  // Multi-day durations survive (migration 005 bound 10080); the old 1440
  // clamp truncated them and push-back overwrote Google (QA P1 #2).
  assert.equal(event.durationMinutes, 4320);
  assert.equal(sanitizeEventInput({ durationMinutes: 999999 }).durationMinutes, 10080);
  assert.equal(event.kind, "personal");
  const commitment = sanitizeCommitmentInput({ title: "y".repeat(400), estimatedMinutes: 99999, cadence: { kind: "weekly", day: 42 } });
  assert.equal(commitment.title?.length, 300);
  assert.equal(commitment.estimatedMinutes, 480);
  assert.deepEqual(commitment.cadence, { kind: "weekly", day: 6 });
  assert.equal(sanitizeAssistantContent("z".repeat(5000)).length, 2000);
});

test("loaded workspace repair drops poison rows and dedupes instead of bricking", () => {
  const clean = sanitizeLoadedWorkspaceLists({
    tasks: [
      { id: "t1", title: "Ok", durationMinutes: 100000, project: "bogus" },
      { id: "t1", title: "Duplicate", durationMinutes: 30, project: "work" },
      { title: "No id", durationMinutes: 30 },
      "garbage",
    ],
    events: [
      { id: "e1", title: "Long", start: "2026-12-30T10:00:00.000Z", durationMinutes: 5000, kind: "meeting" },
      { id: "e2", title: "Bad start", start: "nope", durationMinutes: 30, kind: "meeting" },
    ],
    commitments: [{ id: "c1", title: "c".repeat(400), cadence: { kind: "monthly", dayOfMonth: 99 }, project: "work" }],
    assistantMessages: [
      { id: "m1", role: "assistant", content: "a".repeat(3000), createdAt: 1 },
      { id: "m2", role: "user", content: "   ", createdAt: 2 },
    ],
    inboxItems: [{ id: "i1", title: "i".repeat(400) }],
    capturedDistractions: [{ id: "d1", text: "d".repeat(20000) }],
  });
  assert.equal(clean.tasks.length, 1);
  assert.equal(clean.tasks[0].durationMinutes, 480);
  assert.equal(clean.tasks[0].project, "personal");
  assert.deepEqual(clean.tasks[0].recurrence, { kind: "none" });
  assert.equal(clean.events.length, 1);
  assert.equal(clean.events[0].durationMinutes, 5000);
  assert.equal(clean.commitments[0].title.length, 300);
  assert.deepEqual(clean.commitments[0].cadence, { kind: "monthly", dayOfMonth: 31 });
  assert.equal(clean.assistantMessages.length, 1);
  assert.equal(clean.assistantMessages[0].content.length, 2000);
  assert.equal(clean.inboxItems[0].title.length, 300);
  assert.equal(clean.capturedDistractions[0].text.length, 10000);
});

test("recurrence day fields are filled from the deadline anchor", () => {
  const wednesday = new Date(2026, 11, 30, 17, 0); // Wed 30 Dec 2026 local
  assert.deepEqual(normalizeRecurrence({ kind: "weekly" }, wednesday), { kind: "weekly", day: 3 });
  assert.deepEqual(normalizeRecurrence({ kind: "monthly" }, wednesday), { kind: "monthly", dayOfMonth: 30 });
  assert.deepEqual(normalizeRecurrence({ kind: "bogus" } as never, wednesday), { kind: "none" });
});

test("daily recurrence spawns tomorrow, and late completion never spawns overdue", () => {
  const now = new Date(2026, 11, 30, 18, 0);
  const next = nextRecurrenceDeadline({ recurrence: { kind: "daily" }, deadline: new Date(2026, 11, 30, 17, 0).toISOString() }, now);
  assert.equal(next?.getDate(), 31);
  const late = nextRecurrenceDeadline({ recurrence: { kind: "daily" }, deadline: new Date(2026, 11, 25, 17, 0).toISOString() }, now);
  assert.ok(late && late > now);
  assert.equal(late?.getDate(), 31);
});

test("weekly recurrence lands on the anchored weekday", () => {
  const now = new Date(2026, 11, 30, 18, 0); // Wednesday
  const next = nextRecurrenceDeadline(
    { recurrence: { kind: "weekly", day: 3 }, deadline: new Date(2026, 11, 30, 17, 0).toISOString() },
    now,
  );
  assert.equal(next?.getDay(), 3);
  assert.equal(next?.getDate(), 6); // Wed 6 Jan 2027
  assert.equal(next?.getMonth(), 0);
});

test("monthly recurrence clamps month-end without drifting the anchor day", () => {
  const jan31 = new Date(2027, 0, 31, 17, 0);
  const feb = nextRecurrenceDeadline({ recurrence: { kind: "monthly", dayOfMonth: 31 }, deadline: jan31.toISOString() }, jan31);
  assert.equal(feb?.getMonth(), 1);
  assert.equal(feb?.getDate(), 28);
  const mar = nextRecurrenceDeadline({ recurrence: { kind: "monthly", dayOfMonth: 31 }, deadline: feb!.toISOString() }, feb!);
  assert.equal(mar?.getMonth(), 2);
  assert.equal(mar?.getDate(), 31);
});

test("monthly-first-week recurrence spawns the first business day of next month", () => {
  const now = new Date(2026, 11, 30, 18, 0);
  const next = nextRecurrenceDeadline({ recurrence: { kind: "monthly-first-week" }, deadline: new Date(2026, 11, 1, 17, 0).toISOString() }, now);
  // 1 Jan 2027 is a Friday.
  assert.equal(next?.getFullYear(), 2027);
  assert.equal(next?.getMonth(), 0);
  assert.equal(next?.getDate(), 1);
  assert.equal(nextRecurrenceDeadline({ recurrence: { kind: "none" } }, now), null);
});

test("spawn ids are deterministic per parent and occurrence", () => {
  const a = deterministicSpawnId("parent", "2027-01-01T16:00:00.000Z");
  assert.equal(a, deterministicSpawnId("parent", "2027-01-01T16:00:00.000Z"));
  assert.notEqual(a, deterministicSpawnId("parent", "2027-01-02T16:00:00.000Z"));
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test("commitment occurrences due today materialise today", () => {
  const wednesday = new Date(2026, 11, 30, 18, 0); // Wed, Monday-based day 2
  assert.equal(nextCommitmentOccurrence({ kind: "daily" }, wednesday).getDate(), 30);
  assert.equal(nextCommitmentOccurrence({ kind: "weekly", day: 2 }, wednesday).getDate(), 30);
  assert.equal(nextCommitmentOccurrence({ kind: "weekly", day: 4 }, wednesday).getDate(), 1); // Fri 1 Jan
  assert.equal(nextCommitmentOccurrence({ kind: "monthly", dayOfMonth: 30 }, wednesday).getDate(), 30);
  assert.equal(nextCommitmentOccurrence({ kind: "monthly", dayOfMonth: 15 }, wednesday).getMonth(), 0);
  const firstWeek = nextCommitmentOccurrence({ kind: "monthly-first-week" }, new Date(2027, 0, 1, 9, 0));
  assert.equal(firstWeek.getDate(), 1); // Fri 1 Jan 2027 is the due day itself
  const yearly = nextCommitmentOccurrence({ kind: "yearly", month: 1, day: 29 }, new Date(2027, 0, 1));
  assert.equal(yearly.getDate(), 28); // clamped in a non-leap year
});

test("schedule-at rejects past, after-deadline and overlapping placements", () => {
  const now = new Date(2026, 11, 30, 12, 0);
  const base = { now, durationMinutes: 180, alreadyScheduledMinutes: 0, maxBlockMinutes: 120, busy: [] };
  assert.equal(planScheduleAt({ ...base, startIso: new Date(2026, 11, 30, 11, 0).toISOString() }).reason, "past");
  assert.equal(planScheduleAt({ ...base, startIso: "garbage" }).reason, "invalid-start");
  assert.equal(planScheduleAt({
    ...base,
    startIso: new Date(2026, 11, 31, 12, 0).toISOString(),
    deadline: new Date(2026, 11, 31, 11, 0).toISOString(),
  }).reason, "after-deadline");
  const overlap = planScheduleAt({
    ...base,
    startIso: new Date(2026, 11, 30, 13, 0).toISOString(),
    busy: [{ startMs: new Date(2026, 11, 30, 13, 30).getTime(), endMs: new Date(2026, 11, 30, 14, 30).getTime(), title: "Dentist" }],
  });
  assert.equal(overlap.ok, false);
  assert.equal(overlap.reason, "overlap");
  assert.equal(overlap.conflictTitle, "Dentist");
});

test("schedule-at reports the partial remainder instead of dropping it", () => {
  const now = new Date(2026, 11, 30, 12, 0);
  const plan = planScheduleAt({
    startIso: new Date(2026, 11, 30, 13, 0).toISOString(),
    now, durationMinutes: 180, alreadyScheduledMinutes: 0, maxBlockMinutes: 120, busy: [],
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.blockMinutes, 120);
  assert.equal(plan.remainderMinutes, 60);
  const cappedByDeadline = planScheduleAt({
    startIso: new Date(2026, 11, 30, 13, 0).toISOString(),
    now, durationMinutes: 180, alreadyScheduledMinutes: 0, maxBlockMinutes: 120, busy: [],
    deadline: new Date(2026, 11, 30, 14, 0).toISOString(),
  });
  assert.equal(cappedByDeadline.blockMinutes, 60);
  assert.equal(cappedByDeadline.remainderMinutes, 120);
  assert.equal(planScheduleAt({
    startIso: new Date(2026, 11, 30, 13, 0).toISOString(),
    now, durationMinutes: 60, alreadyScheduledMinutes: 60, maxBlockMinutes: 120, busy: [],
  }).reason, "already-scheduled");
});

import { commitmentOccurrencesToWithdraw } from "./task-sanitize.ts";
import { readFileSync } from "node:fs";

// Wave-2 P2 residual regression tests (2026-12-30): commitments reopen
// pile-up. Completing a commitment occurrence spawns the next pending
// one; reopening the completed one must withdraw that spawn, and edits
// must sync into the pending task. The pure rule is unit-tested here;
// the store wiring is pinned by source guards (store.ts is not
// importable in the node test runner).
test("reopen withdraws only the pending later occurrences of the same commitment", () => {
  const reopened = { id: "t1", commitmentId: "c1", commitmentOccurrence: "2026-12-30T09:00:00.000Z", completed: true };
  const tasks = [
    reopened,
    { id: "t2", commitmentId: "c1", commitmentOccurrence: "2027-01-06T09:00:00.000Z", completed: false },
    { id: "t3", commitmentId: "c1", commitmentOccurrence: "2026-12-23T09:00:00.000Z", completed: false },
    { id: "t4", commitmentId: "c1", commitmentOccurrence: "2027-01-13T09:00:00.000Z", completed: true },
    { id: "t5", commitmentId: "c2", commitmentOccurrence: "2027-01-06T09:00:00.000Z", completed: false },
    { id: "t6", commitmentId: "c1", completed: false },
    { id: "t7", commitmentId: "c1", commitmentOccurrence: "2026-12-30T09:00:00.000Z", completed: false },
  ];
  // t2: pending + later + same commitment -> withdraw. t3 earlier, t4
  // already completed, t5 other commitment, t6 legacy (no occurrence),
  // t7 same-instant (not strictly later) all stay.
  assert.deepEqual(commitmentOccurrencesToWithdraw(tasks, reopened).map((t) => t.id), ["t2"]);
});

test("reopen of a non-commitment or occurrence-less task withdraws nothing", () => {
  const tasks = [
    { id: "t2", commitmentId: "c1", commitmentOccurrence: "2027-01-06T09:00:00.000Z", completed: false },
  ];
  assert.deepEqual(commitmentOccurrencesToWithdraw(tasks, { id: "x", completed: true }), []);
  assert.deepEqual(commitmentOccurrencesToWithdraw(tasks, { id: "x", commitmentId: "c1", completed: true }), []);
});

test("store wiring: reopen withdraws spawns, completion blocks on ANY pending, edits sync to pending task", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  // toggleComplete uses the withdraw rule and drops the withdrawn tasks
  // (and their events) in the same set().
  assert.match(store, /commitmentOccurrencesToWithdraw\(get\(\)\.tasks, task\)/);
  assert.match(store, /withdrawTaskIds\.has\(item\.id\)/);
  // Reopened occurrence becomes the latest materialised one again, so
  // ensureCommitmentTasks does not immediately re-create the next.
  assert.match(store, /lastMaterialisedOccurrence: task\.commitmentOccurrence/);
  // Completion spawns the next occurrence only when NO pending
  // materialised task exists for the commitment (not just this exact
  // occurrence) — the pile-up cannot grow across cycles.
  assert.match(store, /!get\(\)\.tasks\.some\(\(t\) => t\.commitmentId === commitment\.id && !t\.completed\)/);
  // Non-cadence edits (minutes/project/notes/color/title) sync into the
  // pending materialised task instead of leaving it stale.
  const updateCommitment = store.slice(store.indexOf("updateCommitment: (id, rawUpdates)"));
  const syncBlock = updateCommitment.slice(0, updateCommitment.indexOf("removeCommitment:"));
  assert.match(syncBlock, /durationMinutes: updates\.estimatedMinutes \?\? t\.durationMinutes/);
  assert.match(syncBlock, /project: updates\.project \?\? t\.project/);
  assert.match(syncBlock, /notes: updates\.notes \?\? t\.notes/);
  assert.match(syncBlock, /colorIndex: updates\.colorIndex \?\? t\.colorIndex/);
});
