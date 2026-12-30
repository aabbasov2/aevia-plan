import assert from "node:assert/strict";
import test from "node:test";
import { buildTrialDemoPlan, formatDemoMinutes } from "./trial-demo.ts";

// Overnight QA P0 #5: the /trial demo put lunch inside the shift while
// claiming lunch and buffer were protected. Lunch must never overlap
// the shift or the task block.

test("default demo: lunch after a 15:00 shift, task after lunch + buffer", () => {
  const plan = buildTrialDemoPlan({ hours: 5, shiftEndHour: 15, lunchMinutes: 45 });
  assert.equal(plan.totalMinutes, 300);
  assert.equal(plan.leftoverMinutes, 0);
  assert.equal(plan.days.length, 4); // 90 + 90 + 90 + 30
  for (const day of plan.days) {
    assert.equal(formatDemoMinutes(day.lunchStartMinutes), "15:15");
    assert.equal(formatDemoMinutes(day.taskStartMinutes), "16:15");
    assert.ok(day.lunchStartMinutes >= day.shiftEndMinutes + 15);
  }
});

test("lunch and task never overlap the shift or each other, any shift end", () => {
  for (let shiftEndHour = 8; shiftEndHour <= 20; shiftEndHour += 0.5) {
    for (const lunchMinutes of [30, 45, 60]) {
      const plan = buildTrialDemoPlan({ hours: 7.5, shiftEndHour, lunchMinutes });
      for (const day of plan.days) {
        assert.ok(day.lunchStartMinutes >= day.shiftEndMinutes, `lunch inside shift at ${shiftEndHour}`);
        const lunchEnd = day.lunchStartMinutes + day.lunchMinutes;
        const taskEnd = day.taskStartMinutes + day.blockMinutes;
        assert.ok(
          taskEnd <= day.lunchStartMinutes || day.taskStartMinutes >= lunchEnd,
          `task overlaps lunch at shift ${shiftEndHour}, lunch ${lunchMinutes}`,
        );
        assert.ok(day.taskStartMinutes >= day.shiftEndMinutes, `task inside shift at ${shiftEndHour}`);
      }
    }
  }
});

test("early shift: work before lunch when it fits, lunch stays in window", () => {
  const plan = buildTrialDemoPlan({ hours: 1, shiftEndHour: 8, lunchMinutes: 45 });
  assert.equal(formatDemoMinutes(plan.days[0].lunchStartMinutes), "11:30");
  assert.equal(formatDemoMinutes(plan.days[0].taskStartMinutes), "08:15");
});

test("overflow is reported, not stacked into the week", () => {
  const plan = buildTrialDemoPlan({ hours: 40, shiftEndHour: 15, lunchMinutes: 45 });
  assert.equal(plan.days.length, 5);
  assert.equal(plan.leftoverMinutes, 40 * 60 - 5 * 90);
});

test("typed-out-of-range inputs are clamped, never NaN or negative", () => {
  const plan = buildTrialDemoPlan({ hours: Number.NaN, shiftEndHour: 25, lunchMinutes: 45 });
  assert.equal(plan.totalMinutes, 300);
  assert.equal(plan.days[0].shiftEndMinutes, 20 * 60);
  const negative = buildTrialDemoPlan({ hours: -3, shiftEndHour: 2, lunchMinutes: 0 });
  assert.equal(negative.totalMinutes, 60);
  assert.equal(negative.days[0].shiftEndMinutes, 8 * 60);
  assert.equal(negative.days[0].lunchMinutes, 15);
});

test("formatDemoMinutes never renders :60", () => {
  assert.equal(formatDemoMinutes(15 * 60 + 59.6), "16:00");
  assert.equal(formatDemoMinutes(0), "00:00");
});

test("NaN/Infinity shift and lunch fall back, latest plan ends before midnight", () => {
  const nan = buildTrialDemoPlan({ hours: 5, shiftEndHour: Number.NaN, lunchMinutes: Number.NaN });
  assert.equal(nan.days[0].shiftEndMinutes, 15 * 60);
  assert.equal(nan.days[0].lunchMinutes, 45);
  const latest = buildTrialDemoPlan({ hours: 40, shiftEndHour: 20, lunchMinutes: 90 });
  for (const day of latest.days) {
    assert.ok(day.lunchStartMinutes >= day.shiftEndMinutes + 15);
    assert.ok(day.taskStartMinutes + day.blockMinutes <= 24 * 60, "task ends after midnight");
  }
});
