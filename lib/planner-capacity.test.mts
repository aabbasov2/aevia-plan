import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPlan,
  effectiveWindows,
  findLunchStart,
  planningWeekStart,
  scheduledTaskMinutes,
} from "./planner.ts";
import { availableMinutesToday, deriveMetrics, derivePlanHealth } from "./plan-health.ts";
import { checkCapacity, type CapacityInput, type DaySchedule } from "./capacity-checker.ts";
import { findCalendarOverlaps } from "./calendar-conflicts.ts";
import { snapDropTarget } from "./calendar-dnd.ts";
import { shouldHandleCalendarShortcut } from "./calendar-keyboard.ts";
import { DEFAULT_PLANNER_PREFERENCES } from "./preferences.ts";
import type { CalendarEvent, Task } from "./types.ts";

// Wed 2026-12-30 10:00 local; Mon 2026-12-28.
const wed = new Date(2026, 11, 30, 10, 0);
const prefs = { ...DEFAULT_PLANNER_PREFERENCES };
const task = (id: string, durationMinutes: number, deadline?: Date): Task => ({
  id, title: id, durationMinutes, deadline: deadline?.toISOString(),
  recurrence: { kind: "none" }, project: "university",
});
const event = (partial: Partial<CalendarEvent> & { start: Date }): CalendarEvent => ({
  id: partial.id ?? Math.random().toString(36).slice(2),
  title: partial.title ?? "event",
  start: partial.start.toISOString(),
  durationMinutes: partial.durationMinutes ?? 60,
  kind: partial.kind ?? "meeting",
  ...partial,
} as CalendarEvent);
const placed = (plan: ReturnType<typeof buildPlan>) =>
  plan.blocks.reduce((s, b) => s + b.durationMinutes, 0);

// --- D1: after-deadline placement is surfaced, never silent ---

test("deadline exactly now / in the past: placed but flagged late", () => {
  for (const deadline of [wed, new Date(2026, 11, 30, 9, 0)]) {
    const plan = buildPlan([task("a", 60, deadline)], [], prefs, wed, planningWeekStart(wed));
    assert.equal(placed(plan), 60);
    assert.deepEqual(plan.unscheduled, []);
    assert.deepEqual(plan.late, ["a"]);
    assert.ok(plan.lateMinutesByTask.a > 0);
  }
});

test("Saturday task with Sunday deadline placed Monday is flagged late", () => {
  const sat = new Date(2027, 0, 2, 10, 0);
  const sun = new Date(2027, 0, 3, 17, 0);
  const plan = buildPlan([task("a", 60, sun)], [], prefs, sat, planningWeekStart(sat));
  assert.equal(placed(plan), 60);
  assert.equal(new Date(plan.blocks[0].start).getDay(), 1); // Monday
  assert.deepEqual(plan.late, ["a"]);
});

test("future deadline that cannot hold the work: overflow quantified, not slipped", () => {
  // 60m fits before an 11:00 deadline, the other 60m must not silently slip.
  const plan = buildPlan([task("a", 120, new Date(2026, 11, 30, 11, 0))], [], prefs, wed, planningWeekStart(wed));
  assert.deepEqual(plan.unscheduled, ["a"]);
  assert.equal(plan.unscheduledMinutesByTask.a, 60);
  assert.deepEqual(plan.late, []);
  for (const b of plan.blocks) {
    assert.ok(new Date(b.start).getTime() + b.durationMinutes * 60_000 <= new Date(2026, 11, 30, 11, 0).getTime());
  }
});

// --- D2: existing-block accounting ---

test("in-progress block credits elapsed + remaining, no duplicate placement", () => {
  const existing = event({ id: "e1", kind: "task", taskId: "a", start: new Date(2026, 11, 30, 9, 30), durationMinutes: 60 });
  assert.equal(scheduledTaskMinutes([existing], "a", wed), 60);
  const plan = buildPlan([task("a", 60)], [existing], prefs, wed, planningWeekStart(wed));
  assert.equal(plan.blocks.length, 0);
  assert.deepEqual(plan.unscheduled, []);
});

test("overlapping existing blocks count once (union), not double", () => {
  const a = event({ id: "e1", kind: "task", taskId: "a", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 60 });
  const b = event({ id: "e2", kind: "task", taskId: "a", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 60 });
  assert.equal(scheduledTaskMinutes([a, b], "a", wed), 60);
  const plan = buildPlan([task("a", 120)], [a, b], prefs, wed, planningWeekStart(wed));
  assert.equal(placed(plan), 60); // only the genuinely missing hour
});

test("block after the deadline and meeting-kind blocks do not satisfy a task", () => {
  const fri = new Date(2027, 0, 1, 17, 0);
  const after = event({ id: "e1", kind: "task", taskId: "a", start: new Date(2027, 0, 4, 9, 0), durationMinutes: 60 });
  const meeting = event({ id: "e2", kind: "meeting", taskId: "b", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 60 });
  const plan = buildPlan(
    [task("a", 60, fri), task("b", 60)],
    [after, meeting], prefs, wed, planningWeekStart(wed)
  );
  assert.equal(placed(plan), 120);
  assert.deepEqual(plan.unscheduled, []);
});

test("sub-minimum remainder is reported, not emitted as a 10m block", () => {
  const existing = event({ id: "e1", kind: "task", taskId: "a", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 80 });
  const plan = buildPlan([task("a", 90)], [existing], prefs, wed, planningWeekStart(wed));
  assert.equal(plan.blocks.length, 0);
  assert.deepEqual(plan.unscheduled, ["a"]);
  assert.equal(plan.unscheduledMinutesByTask.a, 10);
});

// --- D3: sleep / overnight windows ---

test("effectiveWindows: sleep covering window, nap split, overnight shift", () => {
  assert.deepEqual(
    effectiveWindows({ ...prefs, sleepStartMinutes: 8 * 60, sleepEndMinutes: 19 * 60 }),
    []
  );
  assert.deepEqual(
    effectiveWindows({ ...prefs, sleepStartMinutes: 13 * 60, sleepEndMinutes: 14 * 60 }),
    [{ start: 540, end: 780 }, { start: 840, end: 1080 }]
  );
  assert.deepEqual(
    effectiveWindows({ ...prefs, workStartMinutes: 22 * 60, workEndMinutes: 6 * 60, lunchMode: "off" }),
    [{ start: 1320, end: 1800 }]
  );
  // Normal night sleep does not touch a day window.
  assert.deepEqual(
    effectiveWindows({ ...prefs, sleepStartMinutes: 23 * 60, sleepEndMinutes: 7 * 60 }),
    [{ start: 540, end: 1080 }]
  );
});

test("nap keeps the morning usable; overnight window places at night", () => {
  const nap = buildPlan(
    [task("a", 60)], [],
    { ...prefs, sleepStartMinutes: 13 * 60, sleepEndMinutes: 14 * 60 },
    wed, planningWeekStart(wed)
  );
  assert.equal(new Date(nap.blocks[0].start).getHours(), 10);

  const night = buildPlan(
    [task("a", 60)], [],
    { ...prefs, workStartMinutes: 22 * 60, workEndMinutes: 6 * 60, lunchMode: "off" },
    wed, planningWeekStart(wed)
  );
  assert.equal(placed(night), 60);
  assert.equal(new Date(night.blocks[0].start).getHours(), 22);
});

// --- D4: lunch vs recurring shift ---

test("findLunchStart respects recurring shift Tue-Fri, not just base Monday", () => {
  const mon = new Date(2027, 0, 4);
  const shift = event({
    id: "shift", title: "Shift", start: new Date(2027, 0, 4, 11, 30),
    durationMinutes: 210, kind: "meeting",
    recurrence: { frequency: "daily" },
  });
  for (let d = 0; d < 5; d += 1) {
    const day = new Date(2027, 0, 4 + d);
    const preferred = new Date(2027, 0, 4 + d, 13, 0);
    // Window 11:30-15:00 is fully inside the shift: no lunch fits.
    assert.equal(findLunchStart(preferred, day, prefs, [shift]), null, `day ${d}`);
  }
  void mon;
  // Fixed lunch on a conflict returns null instead of silently moving.
  const fixed = { ...prefs, lunchMode: "fixed" as const };
  assert.equal(findLunchStart(new Date(2027, 0, 5, 13, 0), new Date(2027, 0, 5), fixed, [shift]), null);
  // Exact-gap flexible lunch on a 5m grid (12:10-12:55 gap, buffer 0).
  const before = event({ id: "b1", start: new Date(2027, 0, 5, 11, 30), durationMinutes: 40 });
  const after = event({ id: "b2", start: new Date(2027, 0, 5, 12, 55), durationMinutes: 125 });
  const found = findLunchStart(
    new Date(2027, 0, 5, 13, 0), new Date(2027, 0, 5),
    { ...prefs, bufferMinutes: 0 }, [before, after]
  );
  assert.equal(found?.getHours(), 12);
  assert.equal(found?.getMinutes(), 10);
});

// --- D5: plan-health / Today capacity agreement ---

test("plan health: recurring, in-progress, overlapping, clipped, all-day", () => {
  const baseline = deriveMetrics([], [], prefs, wed);
  // Wed 10-18, Thu/Fri 9-18 = 26h, minus 45m lunch reserve x3, buffer-free
  // empty calendar => 23.8h (planner-consistent, was 26).
  assert.equal(baseline.availableHours, 23.8);

  const inProgress = event({ id: "m1", start: new Date(2026, 11, 30, 9, 0), durationMinutes: 240 });
  const withInProgress = deriveMetrics([], [inProgress], prefs, wed);
  assert.ok(withInProgress.availableHours < baseline.availableHours - 2.5, "3h still running counts");

  const recurring = event({
    id: "m2", start: new Date(2026, 11, 28, 9, 0), durationMinutes: 60,
    recurrence: { frequency: "daily" },
  });
  assert.ok(deriveMetrics([], [recurring], prefs, wed).availableHours < baseline.availableHours - 2);

  const dup1 = event({ id: "m3", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 60 });
  const dup2 = event({ id: "m4", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 60 });
  const single = deriveMetrics([], [dup1], prefs, wed).availableHours;
  const doubled = deriveMetrics([], [dup1, dup2], prefs, wed).availableHours;
  assert.equal(single, doubled); // union, not double-subtract

  const evening = event({ id: "m5", start: new Date(2027, 0, 1, 17, 30), durationMinutes: 120 });
  const eveningAvail = deriveMetrics([], [evening], prefs, wed).availableHours;
  assert.ok(baseline.availableHours - eveningAvail < 1, "only 30m inside window (+buffer) subtracted");

  const allDay = event({ id: "m6", start: new Date(2026, 11, 31, 0, 0), durationMinutes: 0, allDay: true });
  assert.ok(deriveMetrics([], [allDay], prefs, wed).availableHours < baseline.availableHours - 7);
});

test("plan health remaining/unscheduled maths agree (no double subtract)", () => {
  const block = event({ id: "e1", kind: "task", taskId: "a", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 30 });
  const health = derivePlanHealth([task("a", 100)], [block], prefs, wed);
  assert.equal(health.state, "needs-attention");
  if (health.state === "needs-attention") {
    assert.equal(health.remainingHours, 1.2); // 70m
    assert.equal(health.unscheduledHours, 1.2);
    assert.equal(health.scheduledHours, 0.5);
  }
  const block60 = event({ id: "e2", kind: "task", taskId: "a", start: new Date(2026, 11, 31, 9, 0), durationMinutes: 60 });
  const health2 = derivePlanHealth([task("a", 100)], [block60], prefs, wed);
  assert.equal(health2.state, "needs-attention"); // 40m unplaced still warns
});

test("availableMinutesToday matches planner windows (lunch, overlap union)", () => {
  // Wed 10:00, window to 18:00 = 480m, lunch reserve 45m => 435m.
  assert.equal(availableMinutesToday([], prefs, wed), 435);
  const m1 = event({ id: "m1", start: new Date(2026, 11, 30, 10, 0), durationMinutes: 120 });
  const m2 = event({ id: "m2", start: new Date(2026, 11, 30, 10, 0), durationMinutes: 120 });
  // 120m meeting + 10m buffer after (before is past) + 45m lunch.
  assert.equal(availableMinutesToday([m1, m2], prefs, wed), 435 - 130);
});

// --- D6: capacity checker sub-minimum placement honesty ---

const restDay: DaySchedule = { wakeMinutes: 420, sleepMinutes: 1380, shift: null, classes: null };
const capInput = (overrides: Partial<CapacityInput> = {}): CapacityInput => ({
  days: Array.from({ length: 7 }, () => ({ ...restDay })),
  commuteMinutesOneWay: 0, mealsMinutesPerDay: 0, essentialsMinutesPerDay: 0,
  bufferMinutesPerDay: 0, minStudyBlockMinutes: 45, maxStudyMinutesPerDay: 240,
  assignmentMinutes: 0, startDay: 0, deadlineDay: 4, ...overrides,
});

test("capacity: 10m and 100m assignments never spread as sub-minimum sessions", () => {
  const ten = checkCapacity(capInput({ assignmentMinutes: 10 }));
  assert.deepEqual(ten.days.slice(0, 5).map((d) => d.placedMinutes), [10, 0, 0, 0, 0]);
  assert.equal(ten.verdict, "fits");
  const hundred = checkCapacity(capInput({ assignmentMinutes: 100 }));
  assert.ok(hundred.days.every((d) => d.placedMinutes === 0 || d.placedMinutes >= 45));
  assert.equal(hundred.placedMinutes, 100);
});

test("capacity: 46m in two 45m gaps places 45m + 1m overflow, not a fake fit", () => {
  const days = Array.from({ length: 7 }, () => ({ ...restDay }));
  // Awake 7:00-23:00; classes+shift leave exactly two 45m gaps on Monday:
  // gap 7:00-7:45, class 7:45-12:00, gap 12:00-12:45, shift 12:45-23:00.
  days[0] = {
    wakeMinutes: 420, sleepMinutes: 1380,
    classes: { startMinutes: 465, endMinutes: 720 },
    shift: { startMinutes: 765, endMinutes: 1380 },
  };
  const result = checkCapacity(capInput({ days, assignmentMinutes: 46, deadlineDay: 0 }));
  assert.equal(result.days[0].usableStudyMinutes, 90);
  assert.equal(result.placedMinutes, 45);
  assert.equal(result.overflowMinutes, 1);
  assert.equal(result.verdict, "overflow");
});

test("capacity: zero assignment fits even with tiny capacity", () => {
  const result = checkCapacity(capInput({ assignmentMinutes: 0, maxStudyMinutesPerDay: 6, deadlineDay: 4 }));
  assert.equal(result.verdict, "fits");
});

// --- Today interaction guards ---

test("drag outside grid returns no drop target (no 00:00/23:55 teleport)", () => {
  const slots = Array.from({ length: 288 }, (_, i) => ({
    id: `slot-0-${i * 5}`,
    rect: { left: 100, right: 200, top: i * 10, bottom: i * 10 + 10 },
  }));
  const drag = (top: number) => ({ left: 110, right: 190, top, bottom: top + 60, width: 80 });
  assert.equal(snapDropTarget(drag(-800), slots), null);
  assert.equal(snapDropTarget(drag(5000), slots), null);
  assert.equal(snapDropTarget(drag(0), slots), "slot-0-0");
  assert.equal(snapDropTarget(drag(2870), slots), "slot-0-1435");
  assert.equal(snapDropTarget({ ...drag(100), left: 500, right: 580 }, slots), null);
});

test("calendar shortcuts never hijack typing, selection, or modals", () => {
  const base = {
    editableTarget: false, modalOpen: false, hasTextSelection: false,
    focusInsideCalendar: true, focusOnBody: false, modifier: true, key: "c",
  };
  assert.equal(shouldHandleCalendarShortcut(base), true);
  assert.equal(shouldHandleCalendarShortcut({ ...base, editableTarget: true }), false);
  assert.equal(shouldHandleCalendarShortcut({ ...base, modalOpen: true, key: "Delete", modifier: false }), false);
  assert.equal(shouldHandleCalendarShortcut({ ...base, hasTextSelection: true }), false);
  assert.equal(shouldHandleCalendarShortcut({ ...base, hasTextSelection: true, key: "x" }), false);
  assert.equal(shouldHandleCalendarShortcut({ ...base, focusInsideCalendar: false }), false);
  assert.equal(shouldHandleCalendarShortcut({ ...base, focusInsideCalendar: false, focusOnBody: true }), true);
});

test("overlap detection caps pairs instead of exploding quadratically", () => {
  const many = Array.from({ length: 500 }, (_, i) =>
    event({ id: `e${i}`, start: new Date(2026, 11, 30, 9, 0), durationMinutes: 60 })
  );
  const capped = findCalendarOverlaps(many, wed.getTime() - 86_400_000, wed.getTime() + 86_400_000, 51);
  assert.equal(capped.length, 51);
});
