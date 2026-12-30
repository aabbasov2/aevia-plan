import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPACITY_PRESETS,
  checkCapacity,
  cloneCapacityInput,
  formatMinutes,
  minutesToTimeString,
  parseTimeString,
  type CapacityInput,
  type DaySchedule,
} from "./capacity-checker.ts";

const t = (hours: number, minutes = 0) => hours * 60 + minutes;
const restDay: DaySchedule = { wakeMinutes: t(7), sleepMinutes: t(23), shift: null, classes: null };

function input(overrides: Partial<CapacityInput> = {}): CapacityInput {
  return {
    days: Array.from({ length: 7 }, () => ({ ...restDay })),
    commuteMinutesOneWay: 0,
    mealsMinutesPerDay: 0,
    essentialsMinutesPerDay: 0,
    bufferMinutesPerDay: 0,
    minStudyBlockMinutes: 45,
    maxStudyMinutesPerDay: 240,
    assignmentMinutes: 0,
    startDay: 0,
    deadlineDay: 6,
    ...overrides,
  };
}

function withDay(day: Partial<DaySchedule>, index = 0): DaySchedule[] {
  const days = Array.from({ length: 7 }, () => ({ ...restDay }));
  days[index] = { ...restDay, ...day };
  return days;
}

test("awake/sleep window handles sleep after midnight", () => {
  const result = checkCapacity(input({ days: withDay({ wakeMinutes: t(7), sleepMinutes: t(0, 30) }) }));
  assert.equal(result.days[0].sleepMinutes, 390);
  assert.equal(result.days[0].awakeMinutes, 1050);
  assert.ok(result.warnings.some((w) => w.code === "short-sleep" && w.day === 0 && w.minutes === 390));
});

test("shift, commute, meals, essentials and buffer come out of the awake day", () => {
  const result = checkCapacity(
    input({
      days: withDay({ shift: { startMinutes: t(9), endMinutes: t(17) } }),
      commuteMinutesOneWay: 30,
      mealsMinutesPerDay: 90,
      essentialsMinutesPerDay: 60,
      bufferMinutesPerDay: 60,
    }),
  );
  const day = result.days[0];
  assert.equal(day.awakeMinutes, 960);
  assert.equal(day.shiftMinutes, 480);
  assert.equal(day.commuteMinutes, 60);
  assert.equal(day.freeMinutes, 210);
  // Gaps are 90m before the commute and 330m after work; flexible time
  // fills the 90m scrap first, leaving one 210m study block.
  assert.equal(day.usableStudyMinutes, 210);
  // A rest day has no commute.
  assert.equal(result.days[1].commuteMinutes, 0);
});

test("fragmented scraps below the minimum block do not count as study time", () => {
  const days = withDay({
    classes: { startMinutes: t(7, 30), endMinutes: t(12) },
    shift: { startMinutes: t(12, 30), endMinutes: t(17) },
  });
  const noMeals = checkCapacity(input({ days, minStudyBlockMinutes: 60, maxStudyMinutesPerDay: 600 }));
  // Gaps: 30m, 30m, 360m. Only the 360m block is usable.
  assert.equal(noMeals.days[0].usableStudyMinutes, 360);
  // Meals fill the scraps first, so the study block survives intact.
  const withMeals = checkCapacity(
    input({ days, minStudyBlockMinutes: 60, maxStudyMinutesPerDay: 600, mealsMinutesPerDay: 60 }),
  );
  assert.equal(withMeals.days[0].freeMinutes, 360);
  assert.equal(withMeals.days[0].usableStudyMinutes, 360);
});

test("daily fatigue cap limits usable study even on a free day", () => {
  const result = checkCapacity(input({ maxStudyMinutesPerDay: 180 }));
  assert.equal(result.days[5].freeMinutes, 960);
  assert.equal(result.days[5].usableStudyMinutes, 180);
});

test("overnight shift fits an overnight awake window, commute included", () => {
  const result = checkCapacity(
    input({
      days: withDay({
        wakeMinutes: t(14),
        sleepMinutes: t(7),
        shift: { startMinutes: t(22), endMinutes: t(6) },
      }),
      commuteMinutesOneWay: 30,
      maxStudyMinutesPerDay: 600,
    }),
  );
  const day = result.days[0];
  assert.equal(day.sleepMinutes, 420);
  assert.equal(day.shiftMinutes, 480);
  assert.equal(day.commuteMinutes, 60);
  assert.equal(day.sleepConflictMinutes, 0);
  // One 450m gap before leaving for work; the 30m after getting home is a scrap.
  assert.equal(day.usableStudyMinutes, 450);
});

test("a block written after midnight is placed at the end of a late awake window", () => {
  const result = checkCapacity(
    input({
      days: withDay({
        wakeMinutes: t(7),
        sleepMinutes: t(2),
        shift: { startMinutes: t(0, 30), endMinutes: t(2) },
      }),
    }),
  );
  assert.equal(result.days[0].shiftMinutes, 90);
  assert.equal(result.days[0].sleepConflictMinutes, 0);
});

test("shift running into the sleep window is flagged, not silently absorbed", () => {
  const result = checkCapacity(
    input({ days: withDay({ shift: { startMinutes: t(5), endMinutes: t(13) } }) }),
  );
  assert.equal(result.days[0].shiftMinutes, 360);
  assert.equal(result.days[0].sleepConflictMinutes, 120);
  assert.ok(result.warnings.some((w) => w.code === "sleep-conflict" && w.minutes === 120));
});

test("overlapping shift and classes count once and are flagged double-booked", () => {
  const result = checkCapacity(
    input({
      days: withDay({
        shift: { startMinutes: t(9), endMinutes: t(17) },
        classes: { startMinutes: t(16), endMinutes: t(19) },
      }),
    }),
  );
  assert.equal(result.days[0].doubleBookedMinutes, 60);
  assert.equal(result.days[0].freeMinutes, 960 - 600);
  assert.ok(result.warnings.some((w) => w.code === "double-booked" && w.day === 0));
});

test("a day that is overfull before the assignment reports overcommitment and zero usable", () => {
  const result = checkCapacity(
    input({
      days: withDay({ shift: { startMinutes: t(7), endMinutes: t(23) } }),
      mealsMinutesPerDay: 90,
      essentialsMinutesPerDay: 60,
      bufferMinutesPerDay: 60,
      assignmentMinutes: 120,
      deadlineDay: 0,
    }),
  );
  assert.equal(result.days[0].freeMinutes, -210);
  assert.equal(result.days[0].overcommittedMinutes, 210);
  assert.equal(result.days[0].usableStudyMinutes, 0);
  assert.equal(result.overflowMinutes, 120);
  assert.ok(result.warnings.some((w) => w.code === "overcommitted" && w.minutes === 210));
});

test("assignment is spread evenly, respecting each day's cap", () => {
  const days = withDay({ shift: { startMinutes: t(7), endMinutes: t(22) } });
  const result = checkCapacity(
    input({ days, minStudyBlockMinutes: 0, maxStudyMinutesPerDay: 180, assignmentMinutes: 240, deadlineDay: 2 }),
  );
  // Caps are 60 / 180 / 180, so an even spread is 60 / 90 / 90.
  assert.deepEqual(result.days.slice(0, 3).map((d) => d.placedMinutes), [60, 90, 90]);
  assert.deepEqual(result.days.slice(0, 3).map((d) => d.remainingAfterDayMinutes), [180, 90, 0]);
  assert.equal(result.days[0].headroomMinutes, 0);
  assert.equal(result.verdict, "fits");
});

test("spread never emits sub-minimum sessions (was 34/33/33 at a 45m minimum)", () => {
  const result = checkCapacity(
    input({ maxStudyMinutesPerDay: 100, assignmentMinutes: 100, deadlineDay: 2 }),
  );
  assert.deepEqual(result.days.slice(0, 3).map((d) => d.placedMinutes), [50, 50, 0]);
});

test("deadline excludes later days; overflow, extra-per-day and earliest fitting deadline are reported", () => {
  const result = checkCapacity(
    input({ maxStudyMinutesPerDay: 60, assignmentMinutes: 300, deadlineDay: 2 }),
  );
  assert.equal(result.capacityMinutes, 180);
  assert.equal(result.placedMinutes, 180);
  assert.equal(result.overflowMinutes, 120);
  assert.equal(result.extraMinutesPerDayNeeded, 40);
  assert.equal(result.earliestFittingDeadlineDay, 4); // Friday at 60m/day reaches 300m
  assert.equal(result.verdict, "overflow");
  assert.deepEqual(result.days.slice(3).map((d) => d.placedMinutes), [0, 0, 0, 0]);
  assert.equal(result.days[6].remainingAfterDayMinutes, 120);
});

test("overflow that even Sunday cannot absorb has no fitting deadline", () => {
  const result = checkCapacity(
    input({ maxStudyMinutesPerDay: 60, assignmentMinutes: 600, deadlineDay: 2 }),
  );
  assert.equal(result.overflowMinutes, 420);
  assert.equal(result.earliestFittingDeadlineDay, null);
});

test("start day excludes earlier days", () => {
  const result = checkCapacity(
    input({ maxStudyMinutesPerDay: 60, assignmentMinutes: 120, startDay: 2, deadlineDay: 2 }),
  );
  assert.equal(result.availableDays, 1);
  assert.equal(result.placedMinutes, 60);
  assert.equal(result.days[0].available, false);
  assert.equal(result.days[2].placedMinutes, 60);
});

test("deadline before start day places nothing and warns", () => {
  const result = checkCapacity(input({ assignmentMinutes: 120, startDay: 3, deadlineDay: 1 }));
  assert.equal(result.placedMinutes, 0);
  assert.equal(result.overflowMinutes, 120);
  assert.equal(result.earliestFittingDeadlineDay, null);
  assert.ok(result.warnings.some((w) => w.code === "no-available-days"));
});

test("exactly filling capacity is tight, zero assignment fits", () => {
  const exact = checkCapacity(input({ maxStudyMinutesPerDay: 60, assignmentMinutes: 180, deadlineDay: 2 }));
  assert.equal(exact.overflowMinutes, 0);
  assert.equal(exact.headroomMinutes, 0);
  assert.equal(exact.verdict, "tight");
  const none = checkCapacity(input({ assignmentMinutes: 0 }));
  assert.equal(none.verdict, "fits");
  assert.equal(none.placedMinutes, 0);
});

test("invalid numbers are sanitised instead of producing NaN capacity", () => {
  const result = checkCapacity(
    input({
      days: [],
      commuteMinutesOneWay: Number.NaN,
      mealsMinutesPerDay: -30,
      assignmentMinutes: -50,
      startDay: 99,
      deadlineDay: -1,
    }),
  );
  assert.equal(result.days.length, 7);
  assert.equal(result.assignmentMinutes, 0);
  assert.ok(result.days.every((d) => Number.isFinite(d.usableStudyMinutes)));
});

test("presets are realistic and distinct", () => {
  assert.deepEqual(
    CAPACITY_PRESETS.map((p) => p.id),
    ["full-time-study", "part-time", "exam-week"],
  );
  const [fullTime, partTime, exam] = CAPACITY_PRESETS.map((p) => checkCapacity(p.input));

  // Full-time + evening classes: fits the Friday deadline, but only just,
  // and class days carry far less than non-class days.
  assert.equal(fullTime.verdict, "tight");
  assert.equal(fullTime.placedMinutes, 600);
  assert.equal(fullTime.capacityMinutes, 700);
  assert.equal(fullTime.days[1].usableStudyMinutes, 80);
  assert.equal(fullTime.days[0].usableStudyMinutes, 180);
  assert.deepEqual(fullTime.days.slice(5).map((d) => d.placedMinutes), [0, 0]);

  assert.equal(partTime.verdict, "fits");
  assert.equal(partTime.overflowMinutes, 0);
  assert.ok(partTime.headroomMinutes > fullTime.headroomMinutes);

  assert.equal(exam.verdict, "fits");
  assert.equal(exam.placedMinutes, 1500);
  assert.ok(exam.days.every((d) => d.placedMinutes > 0 && d.placedMinutes <= 360));

  for (const preset of CAPACITY_PRESETS) assert.equal(preset.input.days.length, 7);
});

test("cloning a preset input does not share day objects with the preset", () => {
  const clone = cloneCapacityInput(CAPACITY_PRESETS[0].input);
  clone.days[0].wakeMinutes = 0;
  if (clone.days[0].shift) clone.days[0].shift.startMinutes = 0;
  assert.notEqual(CAPACITY_PRESETS[0].input.days[0].wakeMinutes, 0);
  assert.notEqual(CAPACITY_PRESETS[0].input.days[0].shift?.startMinutes, 0);
});

test("time and duration formatting helpers", () => {
  assert.equal(formatMinutes(0), "0m");
  assert.equal(formatMinutes(45), "45m");
  assert.equal(formatMinutes(60), "1h");
  assert.equal(formatMinutes(95), "1h 35m");
  assert.equal(formatMinutes(-30), "-30m");
  assert.equal(minutesToTimeString(0), "00:00");
  assert.equal(minutesToTimeString(t(23, 30)), "23:30");
  assert.equal(minutesToTimeString(t(24, 15)), "00:15");
  assert.equal(parseTimeString("07:05"), 425);
  assert.equal(parseTimeString("24:00"), null);
  assert.equal(parseTimeString("nope"), null);
});
