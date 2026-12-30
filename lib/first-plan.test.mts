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

import { buildFirstPlanAlternatives } from "./planner.ts";
test("screenshot case: 5h essay due Fri 17:00 spreads Mon-Fri, never stacks Monday", () => {
  const friday = new Date(2027, 0, 8, 17, 0).toISOString();
  const wide = { ...prefs, workStartMinutes: 480, workEndMinutes: 1200 };
  const alts = buildFirstPlanAlternatives(task(300, friday), [], wide, monday);
  const balanced = alts.find((a) => a.id === "balanced")!;
  assert.equal(balanced.scheduledMinutes, 300);
  assert.equal(balanced.daysUsed, 5);
  const perDay = new Map<string, number>();
  for (const b of balanced.blocks) {
    const d = new Date(b.start); const key = d.toDateString();
    perDay.set(key, (perDay.get(key) ?? 0) + b.durationMinutes);
    assert.ok(b.durationMinutes >= 45 && b.durationMinutes <= 75);
    assert.ok(d.getTime() + b.durationMinutes * 60000 <= new Date(friday).getTime());
  }
  assert.deepEqual([...perDay.values()], [60, 60, 60, 60, 60]);
  const light = alts.find((a) => a.id === "light")!;
  assert.equal(light.scheduledMinutes, 225); assert.equal(light.unscheduledMinutes, 75);
  const safe = alts.find((a) => a.id === "deadline")!;
  assert.equal(safe.scheduledMinutes, 300);
  assert.ok(new Date(safe.finishAt!).getDay() <= 4, "finishes by Thursday, Friday is buffer");
});
test("first plan respects fixed events, lunch, and breaks", () => {
  const friday = new Date(2027, 0, 8, 17, 0).toISOString();
  const wide = { ...prefs, workStartMinutes: 480, workEndMinutes: 1200 };
  const shift = { id: "s1", title: "Shift", start: new Date(2027, 0, 4, 8, 0).toISOString(), durationMinutes: 480, kind: "meeting" as const };
  const [balanced] = buildFirstPlanAlternatives(task(600, friday), [shift], wide, monday);
  for (const b of balanced.blocks) {
    const s = new Date(b.start); const e = new Date(s.getTime() + b.durationMinutes * 60000);
    assert.ok(!(s < new Date(2027, 0, 4, 16, 0) && e > new Date(2027, 0, 4, 8, 0)), "overlaps shift");
    const lunchStart = new Date(s); lunchStart.setHours(14, 15, 0, 0);
    const lunchEnd = new Date(s); lunchEnd.setHours(15, 0, 0, 0);
    assert.ok(!(s < lunchEnd && e > lunchStart), "overlaps reserved lunch");
  }
  const sorted = [...balanced.blocks].sort((a, b) => a.start.localeCompare(b.start));
  for (let i = 1; i < sorted.length; i += 1) {
    const prevEnd = new Date(sorted[i - 1].start).getTime() + sorted[i - 1].durationMinutes * 60000;
    if (new Date(sorted[i].start).toDateString() === new Date(sorted[i - 1].start).toDateString())
      assert.ok(new Date(sorted[i].start).getTime() - prevEnd >= 20 * 60000, "break under 20m");
  }
});
test("evening signup: no slot today redistributes over remaining days", () => {
  const tuesdayEvening = new Date(2026, 11, 29, 21, 8);
  const friday = new Date(2027, 0, 1, 17, 0).toISOString();
  const alts = buildFirstPlanAlternatives(task(240, friday), [], prefs, tuesdayEvening);
  const balanced = alts.find((a) => a.id === "balanced")!;
  assert.equal(balanced.scheduledMinutes, 240);
  assert.equal(balanced.daysUsed, 3);
  assert.ok(balanced.blocks.every((b) => new Date(b.start).getDay() >= 3));
});

// P0 #1 regression: buildPlan placed blocks Mon/Tue (already past) when run
// mid-week. Wednesday run must only place Wed-from-now onward.
test("Wednesday current-week run never places blocks in the past", () => {
  const wednesday = new Date(2026, 11, 30, 10, 0); // Wed 30 Dec 2026 10:00 local
  assert.equal(wednesday.getDay(), 3);
  const plan = buildPlan([task(300)], [], prefs, wednesday, planningWeekStart(wednesday));
  assert.ok(plan.blocks.length > 0);
  assert.equal(plan.blocks.reduce((s, b) => s + b.durationMinutes, 0), 300);
  assert.deepEqual(plan.unscheduled, []);
  for (const b of plan.blocks) {
    const start = new Date(b.start);
    assert.ok(start >= wednesday, `block in the past: ${b.start}`);
    assert.ok(start.getDay() >= 3 && start.getDay() <= 5, `block before Wednesday: ${b.start}`);
  }
});
test("Friday-evening run reports unscheduled instead of backfilling the week", () => {
  const friday = new Date(2027, 0, 8, 17, 30); // window ends 18:00
  const plan = buildPlan([task(120)], [], prefs, friday, planningWeekStart(friday));
  assert.deepEqual(plan.blocks, []);
  assert.deepEqual(plan.unscheduled, ["t1"]);
});
test("past targetWeek places nothing (recovery/AI rangeStart guard)", () => {
  const wednesday = new Date(2026, 11, 30, 10, 0);
  const lastWeek = new Date(2026, 11, 21, 9, 0); // Monday of previous week
  const plan = buildPlan([task(60)], [], prefs, wednesday, lastWeek);
  assert.deepEqual(plan.blocks, []);
  assert.deepEqual(plan.unscheduled, ["t1"]);
});
