import assert from "node:assert/strict";
import test from "node:test";
import { buildPlan, effectiveWindow, planningWeekStart } from "./planner.ts";
import { DEFAULT_PLANNER_PREFERENCES } from "./preferences.ts";
const prefs = { ...DEFAULT_PLANNER_PREFERENCES, workStartMinutes: 540, workEndMinutes: 1080 };
const task = (durationMinutes: number, deadline?: string) => ({ id: "t1", title: "Essay", durationMinutes, focusBlockMinutes: 60, splitPreference: true, deadline, recurrence: { kind: "none" as const }, project: "university" as const });
// Monday 2027-01-04 08:00 local
const monday = new Date(2027, 0, 4, 8, 0);
test("no-deadline task is placed this week", () => {
  const plan = buildPlan([task(120)], [], prefs, monday, planningWeekStart(monday));
  assert.equal(plan.blocks.reduce((s, b) => s + b.durationMinutes, 0), 120);
  assert.deepEqual(plan.unscheduled, []);
});
test("partial placement: what fits is placed, remainder reported", () => {
  const plan = buildPlan([task(60 * 60)], [], prefs, monday, planningWeekStart(monday));
  const placed = plan.blocks.reduce((s, b) => s + b.durationMinutes, 0);
  assert.ok(placed > 0 && placed < 3600);
  assert.deepEqual(plan.unscheduled, ["t1"]);
});
test("weekend rolls to next week", () => {
  const saturday = new Date(2027, 0, 9, 10, 0);
  const start = planningWeekStart(saturday);
  assert.equal(start.getDay(), 1); assert.ok(start > saturday);
});
test("lunch-off frees the lunch hour; lunch-on blocks it", () => {
  const noon = { ...prefs, workStartMinutes: 720, workEndMinutes: 900, lunchStartMinutes: 780, lunchDurationMinutes: 60 };
  const on = buildPlan([task(180)], [], noon, monday, planningWeekStart(monday));
  const off = buildPlan([task(180)], [], { ...noon, lunchEnabled: false }, monday, planningWeekStart(monday));
  const mins = (p: typeof on) => p.blocks.reduce((s, b) => s + b.durationMinutes, 0);
  assert.ok(mins(off) >= mins(on));
  for (const b of on.blocks) { const h = new Date(b.start).getHours(); assert.ok(h < 13 || h >= 14, `block in lunch ${b.start}`); }
});
test("sleep guardrail clamps window; preview blocks are deterministic", () => {
  assert.deepEqual(effectiveWindow({ ...prefs, sleepEndMinutes: 600, sleepStartMinutes: 1020 }), { start: 600, end: 1020 });
  const a = buildPlan([task(180)], [], prefs, monday, planningWeekStart(monday));
  const b = buildPlan([task(180)], [], prefs, monday, planningWeekStart(monday));
  assert.deepEqual(a.blocks.map((x) => [x.start, x.durationMinutes]), b.blocks.map((x) => [x.start, x.durationMinutes]));
});
