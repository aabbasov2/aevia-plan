/**
 * Realistic, day-by-day capacity checker (pure logic, no UI / storage).
 *
 * Model
 * -----
 * A week is Monday..Sunday (day indexes 0..6). Every day has its own
 * wake/sleep window, an optional work shift and an optional class block.
 * Times are minutes after midnight (0..1439). A sleep time at or before the
 * wake time means "after midnight"; likewise a shift/class whose end is
 * before its start runs past midnight (end == start means zero length).
 *
 * Fixed commitments (shift, classes, and one round-trip commute on any day
 * that has a shift or classes) are placed as intervals inside the awake
 * window, so fragmented free time is visible instead of being averaged away.
 * Meals, daily essentials and a protected buffer are flexible: they are
 * deducted from the free gaps smallest-first, i.e. they fill the scraps
 * before eating into a block you could actually study in.
 *
 * Usable study time on a day is what remains in gaps of at least
 * `minStudyBlockMinutes`, capped at `maxStudyMinutesPerDay` (fatigue is
 * real: a free Sunday is not ten hours of assignment). The assignment is
 * then spread as evenly as possible over the days from `startDay` to
 * `deadlineDay` inclusive, respecting each day's usable cap; whatever does
 * not fit is reported as overflow rather than silently assumed away.
 */

export const DAY_NAMES = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
] as const;

export const DAY_SHORT_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export type TimeBlock = {
  /** Minutes after midnight, 0..1439. */
  startMinutes: number;
  /** Minutes after midnight, 0..1439. Before start = runs past midnight. */
  endMinutes: number;
};

export type DaySchedule = {
  wakeMinutes: number;
  sleepMinutes: number;
  shift: TimeBlock | null;
  classes: TimeBlock | null;
};

export type CapacityInput = {
  /** Exactly 7 entries, Monday first. Missing entries are treated as rest days. */
  days: DaySchedule[];
  /** One-way commute; charged as a round trip on shift/class days. */
  commuteMinutesOneWay: number;
  mealsMinutesPerDay: number;
  /** Shower, chores, admin, getting ready — the non-negotiables. */
  essentialsMinutesPerDay: number;
  /** Unplanned slack protected every day before study is counted. */
  bufferMinutesPerDay: number;
  /** Free gaps shorter than this do not count as study time. */
  minStudyBlockMinutes: number;
  /** Fatigue cap: most assignment work counted on any single day. */
  maxStudyMinutesPerDay: number;
  assignmentMinutes: number;
  /** First day the assignment can be worked on, 0 = Monday. */
  startDay: number;
  /** Due at the end of this day, 0 = Monday. Days after it get nothing. */
  deadlineDay: number;
};

export type CapacityWarningCode =
  | "short-sleep"
  | "sleep-conflict"
  | "overcommitted"
  | "double-booked"
  | "long-awake"
  | "no-available-days";

export type CapacityWarning = {
  code: CapacityWarningCode;
  /** Day index, or null for week-level warnings. */
  day: number | null;
  minutes: number;
};

export type DayCapacity = {
  day: number;
  awakeMinutes: number;
  sleepMinutes: number;
  /** Minutes of shift/classes inside the awake window. */
  shiftMinutes: number;
  classMinutes: number;
  commuteMinutes: number;
  mealsMinutes: number;
  essentialsMinutes: number;
  bufferMinutes: number;
  /** Awake time left after fixed commitments, meals, essentials, buffer. Negative = overcommitted. */
  freeMinutes: number;
  overcommittedMinutes: number;
  /** Free time that can realistically hold assignment work (block size + fatigue cap applied). */
  usableStudyMinutes: number;
  /** Assignment minutes placed on this day. */
  placedMinutes: number;
  /** Usable capacity not used by the assignment. */
  headroomMinutes: number;
  /** Assignment still unplaced after this day (the overflow, as it stands that evening). */
  remainingAfterDayMinutes: number;
  /** Shift/class/commute minutes that fall inside the sleep window. */
  sleepConflictMinutes: number;
  /** Minutes where shift and classes overlap each other. */
  doubleBookedMinutes: number;
  /** True when the day is inside the start..deadline window. */
  available: boolean;
};

export type CapacityVerdict = "fits" | "tight" | "overflow";

export type CapacityResult = {
  days: DayCapacity[];
  assignmentMinutes: number;
  placedMinutes: number;
  overflowMinutes: number;
  /** Total usable study capacity between startDay and deadlineDay. */
  capacityMinutes: number;
  headroomMinutes: number;
  availableDays: number;
  verdict: CapacityVerdict;
  /** Extra study minutes needed on every available day to clear the overflow. */
  extraMinutesPerDayNeeded: number;
  /** First later day in the week by which it would fit, or null if even Sunday is not enough. */
  earliestFittingDeadlineDay: number | null;
  warnings: CapacityWarning[];
};

const DAY_MINUTES = 1440;
const SHORT_SLEEP_MINUTES = 7 * 60;
const LONG_AWAKE_MINUTES = 18 * 60;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function nonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function timeOfDay(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return ((Math.round(value) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

type Interval = { start: number; end: number };

function overlapMinutes(a: Interval, b: Interval): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

function unionMinutes(intervals: Interval[]): number {
  const sorted = intervals
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let total = 0;
  let cursor = -Infinity;
  for (const interval of sorted) {
    const start = Math.max(interval.start, cursor);
    if (interval.end > start) total += interval.end - start;
    cursor = Math.max(cursor, interval.end);
  }
  return total;
}

/**
 * Place a time-of-day block on the day's absolute timeline. The awake window
 * may run past midnight (e.g. wake 07:00, sleep 01:00 => [420, 1500)), and a
 * block written as 00:30-02:00 usually means the small hours at the end of
 * that window, not the start of the calendar day. Pick whichever placement
 * (same day or +24h) overlaps the awake window most; ties keep the earlier.
 */
function placeBlock(block: TimeBlock, awake: Interval): Interval | null {
  const start = timeOfDay(block.startMinutes);
  const end = timeOfDay(block.endMinutes);
  if (end === start) return null;
  const duration = end > start ? end - start : end + DAY_MINUTES - start;
  const candidates: Interval[] = [
    { start, end: start + duration },
    { start: start + DAY_MINUTES, end: start + DAY_MINUTES + duration },
    { start: start - DAY_MINUTES, end: start - DAY_MINUTES + duration },
  ];
  let best = candidates[0];
  let bestOverlap = overlapMinutes(best, awake);
  for (const candidate of candidates.slice(1)) {
    const overlap = overlapMinutes(candidate, awake);
    if (overlap > bestOverlap) {
      best = candidate;
      bestOverlap = overlap;
    }
  }
  return best;
}

function clip(interval: Interval, window: Interval): Interval {
  return {
    start: Math.max(interval.start, window.start),
    end: Math.min(interval.end, window.end),
  };
}

function freeGaps(window: Interval, fixed: Interval[]): Interval[] {
  const sorted = fixed
    .map((i) => clip(i, window))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const gaps: Interval[] = [];
  let cursor = window.start;
  for (const interval of sorted) {
    if (interval.start > cursor) gaps.push({ start: cursor, end: interval.start });
    cursor = Math.max(cursor, interval.end);
  }
  if (cursor < window.end) gaps.push({ start: cursor, end: window.end });
  return gaps;
}

/**
 * Deduct flexible minutes (meals, essentials, buffer) from free gaps,
 * smallest gap first, so short scraps are spent before study-sized blocks.
 * Returns the remaining gap lengths.
 */
function deductFlexible(gaps: Interval[], flexibleMinutes: number): number[] {
  const lengths = gaps.map((g) => g.end - g.start).sort((a, b) => a - b);
  let remaining = flexibleMinutes;
  for (let i = 0; i < lengths.length && remaining > 0; i += 1) {
    const taken = Math.min(lengths[i], remaining);
    lengths[i] -= taken;
    remaining -= taken;
  }
  return lengths.filter((length) => length > 0);
}

function sanitizeDay(day: DaySchedule | undefined): DaySchedule {
  if (!day) return { wakeMinutes: 8 * 60, sleepMinutes: 23 * 60, shift: null, classes: null };
  return {
    wakeMinutes: timeOfDay(day.wakeMinutes),
    sleepMinutes: timeOfDay(day.sleepMinutes),
    shift: day.shift
      ? { startMinutes: timeOfDay(day.shift.startMinutes), endMinutes: timeOfDay(day.shift.endMinutes) }
      : null,
    classes: day.classes
      ? { startMinutes: timeOfDay(day.classes.startMinutes), endMinutes: timeOfDay(day.classes.endMinutes) }
      : null,
  };
}

export function checkCapacity(rawInput: CapacityInput): CapacityResult {
  const input: CapacityInput = {
    days: Array.from({ length: 7 }, (_, i) => sanitizeDay(rawInput.days?.[i])),
    commuteMinutesOneWay: nonNegative(rawInput.commuteMinutesOneWay),
    mealsMinutesPerDay: nonNegative(rawInput.mealsMinutesPerDay),
    essentialsMinutesPerDay: nonNegative(rawInput.essentialsMinutesPerDay),
    bufferMinutesPerDay: nonNegative(rawInput.bufferMinutesPerDay),
    minStudyBlockMinutes: nonNegative(rawInput.minStudyBlockMinutes),
    maxStudyMinutesPerDay: nonNegative(rawInput.maxStudyMinutesPerDay),
    assignmentMinutes: nonNegative(rawInput.assignmentMinutes),
    startDay: Math.round(clamp(rawInput.startDay, 0, 6)),
    deadlineDay: Math.round(clamp(rawInput.deadlineDay, 0, 6)),
  };
  const hasWindow = input.deadlineDay >= input.startDay;
  const warnings: CapacityWarning[] = [];

  const dayGaps: number[][] = [];
  const days: DayCapacity[] = input.days.map((day, index) => {
    const sleepMinutes = (day.wakeMinutes - day.sleepMinutes + DAY_MINUTES) % DAY_MINUTES;
    const awakeMinutes = DAY_MINUTES - sleepMinutes;
    const awake: Interval = { start: day.wakeMinutes, end: day.wakeMinutes + awakeMinutes };

    const shift = day.shift ? placeBlock(day.shift, awake) : null;
    const classes = day.classes ? placeBlock(day.classes, awake) : null;
    const outings = [shift, classes].filter((i): i is Interval => i !== null);

    // One round trip per day out of the house: there before the first
    // commitment, back after the last. Shift-then-class days are chained.
    const commute: Interval[] = [];
    if (outings.length > 0 && input.commuteMinutesOneWay > 0) {
      const firstStart = Math.min(...outings.map((i) => i.start));
      const lastEnd = Math.max(...outings.map((i) => i.end));
      commute.push({ start: firstStart - input.commuteMinutesOneWay, end: firstStart });
      commute.push({ start: lastEnd, end: lastEnd + input.commuteMinutesOneWay });
    }

    const fixed = [...outings, ...commute];
    const fixedInsideAwake = unionMinutes(fixed.map((i) => clip(i, awake)));
    const sleepConflictMinutes = unionMinutes(fixed) - fixedInsideAwake;
    const doubleBookedMinutes =
      shift && classes ? overlapMinutes(clip(shift, awake), clip(classes, awake)) : 0;

    const flexibleMinutes =
      input.mealsMinutesPerDay + input.essentialsMinutesPerDay + input.bufferMinutesPerDay;
    const freeMinutes = awakeMinutes - fixedInsideAwake - flexibleMinutes;
    const remainingGaps = deductFlexible(freeGaps(awake, fixed), flexibleMinutes);
    const usableRaw = remainingGaps
      .filter((length) => length >= input.minStudyBlockMinutes)
      .reduce((sum, length) => sum + length, 0);
    const usableStudyMinutes = Math.min(input.maxStudyMinutesPerDay, usableRaw);
    dayGaps[index] = remainingGaps.filter((length) => length >= input.minStudyBlockMinutes);

    if (sleepMinutes < SHORT_SLEEP_MINUTES) {
      warnings.push({ code: "short-sleep", day: index, minutes: sleepMinutes });
    }
    if (awakeMinutes > LONG_AWAKE_MINUTES) {
      warnings.push({ code: "long-awake", day: index, minutes: awakeMinutes });
    }
    if (sleepConflictMinutes > 0) {
      warnings.push({ code: "sleep-conflict", day: index, minutes: sleepConflictMinutes });
    }
    if (doubleBookedMinutes > 0) {
      warnings.push({ code: "double-booked", day: index, minutes: doubleBookedMinutes });
    }
    if (freeMinutes < 0) {
      warnings.push({ code: "overcommitted", day: index, minutes: -freeMinutes });
    }

    return {
      day: index,
      awakeMinutes,
      sleepMinutes,
      shiftMinutes: shift ? overlapMinutes(shift, awake) : 0,
      classMinutes: classes ? overlapMinutes(classes, awake) : 0,
      commuteMinutes: commute.reduce((sum, i) => sum + overlapMinutes(i, awake), 0),
      mealsMinutes: input.mealsMinutesPerDay,
      essentialsMinutes: input.essentialsMinutesPerDay,
      bufferMinutes: input.bufferMinutesPerDay,
      freeMinutes,
      overcommittedMinutes: Math.max(0, -freeMinutes),
      usableStudyMinutes,
      placedMinutes: 0,
      headroomMinutes: usableStudyMinutes,
      remainingAfterDayMinutes: input.assignmentMinutes,
      sleepConflictMinutes,
      doubleBookedMinutes,
      available: hasWindow && index >= input.startDay && index <= input.deadlineDay,
    };
  });

  // Spread the assignment as evenly as possible across the available days,
  // respecting each day's usable cap (water-filling) AND the minimum study
  // block: a day's placed minutes must be representable as sessions of at
  // least minStudyBlockMinutes inside that day's actual gaps. 10m over five
  // days is one 10m session, not five fake 2m sessions; 46m in two 45m gaps
  // places 45m and reports 1m overflow instead of claiming a fit.
  const available = days.filter((d) => d.available);
  const capacityMinutes = available.reduce((sum, d) => sum + d.usableStudyMinutes, 0);
  const placedTarget = Math.min(input.assignmentMinutes, capacityMinutes);
  const minBlock = input.minStudyBlockMinutes;
  const achievable = (day: DayCapacity, amount: number): boolean => {
    if (amount === 0) return true;
    if (amount > day.usableStudyMinutes) return false;
    // A whole assignment smaller than the minimum is one short session.
    if (input.assignmentMinutes < minBlock) return amount <= input.assignmentMinutes;
    if (amount < minBlock) return false;
    // Achievable amounts are a union of intervals: each gap contributes
    // either nothing or a session in [minBlock, gap].
    let intervals: Array<[number, number]> = [[0, 0]];
    for (const gap of dayGaps[day.day] ?? []) {
      const next: Array<[number, number]> = [...intervals];
      for (const [lo, hi] of intervals) next.push([lo + minBlock, hi + gap]);
      next.sort((a, b) => a[0] - b[0]);
      intervals = [];
      for (const interval of next) {
        const last = intervals[intervals.length - 1];
        if (last && interval[0] <= last[1] + 1) last[1] = Math.max(last[1], interval[1]);
        else intervals.push([...interval]);
      }
    }
    return intervals.some(([lo, hi]) => amount >= lo && amount <= Math.min(hi, day.usableStudyMinutes));
  };
  if (available.length > 0 && placedTarget > 0) {
    // Use only as many days as can each hold a real session, earliest first,
    // expanding until their caps can hold the target.
    const eligible = available.filter((d) => d.usableStudyMinutes > 0);
    let activeCount = minBlock > 0
      ? Math.max(1, Math.min(eligible.length, Math.floor(placedTarget / minBlock) || 1))
      : eligible.length;
    while (
      activeCount < eligible.length &&
      eligible.slice(0, activeCount).reduce((sum, d) => sum + d.usableStudyMinutes, 0) < placedTarget
    ) activeCount += 1;
    const active = eligible.slice(0, activeCount);
    let low = 0;
    let high = Math.max(...active.map((d) => d.usableStudyMinutes));
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      const total = active.reduce((sum, d) => sum + Math.min(d.usableStudyMinutes, mid), 0);
      if (total <= placedTarget) low = mid;
      else high = mid - 1;
    }
    let placed = 0;
    for (const day of active) {
      day.placedMinutes = Math.min(day.usableStudyMinutes, low);
      placed += day.placedMinutes;
    }
    for (const day of active) {
      if (placed >= placedTarget) break;
      if (day.placedMinutes < day.usableStudyMinutes) {
        day.placedMinutes += 1;
        placed += 1;
      }
    }
    // Repair amounts the gap structure cannot hold: shrink to the nearest
    // achievable amount, then redistribute the freed minutes where they fit
    // as real sessions. Whatever cannot be redistributed stays overflow.
    let freed = 0;
    for (const day of available) {
      if (day.placedMinutes > 0 && !achievable(day, day.placedMinutes)) {
        let shrunk = day.placedMinutes - 1;
        while (shrunk > 0 && !achievable(day, shrunk)) shrunk -= 1;
        freed += day.placedMinutes - shrunk;
        day.placedMinutes = shrunk;
      }
    }
    while (freed > 0) {
      let progressed = false;
      for (const day of available) {
        if (freed <= 0) break;
        const headroom = day.usableStudyMinutes - day.placedMinutes;
        for (let add = Math.min(freed, headroom); add > 0; add -= 1) {
          if (achievable(day, day.placedMinutes + add)) {
            day.placedMinutes += add;
            freed -= add;
            progressed = true;
            break;
          }
        }
      }
      if (!progressed) break;
    }
  }

  let cumulativePlaced = 0;
  for (const day of days) {
    cumulativePlaced += day.placedMinutes;
    day.headroomMinutes = day.usableStudyMinutes - day.placedMinutes;
    day.remainingAfterDayMinutes = input.assignmentMinutes - cumulativePlaced;
  }

  const placedMinutes = cumulativePlaced;
  const overflowMinutes = input.assignmentMinutes - placedMinutes;
  const headroomMinutes = capacityMinutes - placedMinutes;

  if (!hasWindow || available.length === 0) {
    warnings.push({ code: "no-available-days", day: null, minutes: input.assignmentMinutes });
  }

  let earliestFittingDeadlineDay: number | null = null;
  if (overflowMinutes > 0 && hasWindow) {
    let cumulativeCapacity = 0;
    for (let index = input.startDay; index <= 6; index += 1) {
      cumulativeCapacity += days[index].usableStudyMinutes;
      if (cumulativeCapacity >= input.assignmentMinutes) {
        earliestFittingDeadlineDay = index;
        break;
      }
    }
  }

  const verdict: CapacityVerdict =
    overflowMinutes > 0
      ? "overflow"
      : input.assignmentMinutes > 0 &&
          capacityMinutes > 0 &&
          headroomMinutes < Math.max(60, capacityMinutes * 0.15)
        ? "tight"
        : "fits";

  return {
    days,
    assignmentMinutes: input.assignmentMinutes,
    placedMinutes,
    overflowMinutes,
    capacityMinutes,
    headroomMinutes,
    availableDays: available.length,
    verdict,
    extraMinutesPerDayNeeded:
      overflowMinutes > 0 && available.length > 0
        ? Math.ceil(overflowMinutes / available.length)
        : 0,
    earliestFittingDeadlineDay,
    warnings,
  };
}

/* ------------------------------------------------------------------ */
/* Presets                                                             */
/* ------------------------------------------------------------------ */

export type CapacityPresetId = "full-time-study" | "part-time" | "exam-week";

export type CapacityPreset = {
  id: CapacityPresetId;
  label: string;
  description: string;
  input: CapacityInput;
};

function week(
  weekday: DaySchedule,
  weekend: DaySchedule,
  overrides: Partial<Record<number, Partial<DaySchedule>>> = {},
): DaySchedule[] {
  return Array.from({ length: 7 }, (_, i) => {
    const base = i < 5 ? weekday : weekend;
    const override = overrides[i] ?? {};
    return {
      wakeMinutes: override.wakeMinutes ?? base.wakeMinutes,
      sleepMinutes: override.sleepMinutes ?? base.sleepMinutes,
      shift: override.shift !== undefined ? override.shift : base.shift,
      classes: override.classes !== undefined ? override.classes : base.classes,
    };
  });
}

const t = (hours: number, minutes = 0) => hours * 60 + minutes;

export const CAPACITY_PRESETS: CapacityPreset[] = [
  {
    id: "full-time-study",
    label: "Full-time work + study",
    description: "40h job Mon-Fri, evening classes Tue & Thu, 10h assignment due Friday.",
    input: {
      days: week(
        { wakeMinutes: t(7), sleepMinutes: t(23, 30), shift: { startMinutes: t(9), endMinutes: t(17) }, classes: null },
        { wakeMinutes: t(9), sleepMinutes: t(0), shift: null, classes: null },
        {
          1: { classes: { startMinutes: t(18, 30), endMinutes: t(21) } },
          3: { classes: { startMinutes: t(18, 30), endMinutes: t(21) } },
        },
      ),
      commuteMinutesOneWay: 35,
      mealsMinutesPerDay: 90,
      essentialsMinutesPerDay: 60,
      bufferMinutesPerDay: 60,
      minStudyBlockMinutes: 45,
      maxStudyMinutesPerDay: 180,
      assignmentMinutes: 10 * 60,
      startDay: 0,
      deadlineDay: 4,
    },
  },
  {
    id: "part-time",
    label: "Part-time work",
    description: "Three 6h shifts, classes Tue & Thu, 12h assignment due Friday.",
    input: {
      days: week(
        { wakeMinutes: t(7, 30), sleepMinutes: t(23), shift: null, classes: null },
        { wakeMinutes: t(9), sleepMinutes: t(0, 30), shift: null, classes: null },
        {
          0: { shift: { startMinutes: t(10), endMinutes: t(16) } },
          1: { classes: { startMinutes: t(10), endMinutes: t(13) } },
          2: { shift: { startMinutes: t(10), endMinutes: t(16) } },
          3: { classes: { startMinutes: t(10), endMinutes: t(13) } },
          4: { shift: { startMinutes: t(10), endMinutes: t(16) } },
        },
      ),
      commuteMinutesOneWay: 25,
      mealsMinutesPerDay: 90,
      essentialsMinutesPerDay: 60,
      bufferMinutesPerDay: 60,
      minStudyBlockMinutes: 45,
      maxStudyMinutesPerDay: 240,
      assignmentMinutes: 12 * 60,
      startDay: 0,
      deadlineDay: 4,
    },
  },
  {
    id: "exam-week",
    label: "Exam week",
    description: "No shifts, morning revision lectures, 25h of revision due Sunday.",
    input: {
      days: week(
        { wakeMinutes: t(7), sleepMinutes: t(23), shift: null, classes: { startMinutes: t(9), endMinutes: t(12) } },
        { wakeMinutes: t(8), sleepMinutes: t(23, 30), shift: null, classes: null },
      ),
      commuteMinutesOneWay: 20,
      mealsMinutesPerDay: 75,
      essentialsMinutesPerDay: 45,
      bufferMinutesPerDay: 45,
      minStudyBlockMinutes: 60,
      maxStudyMinutesPerDay: 360,
      assignmentMinutes: 25 * 60,
      startDay: 0,
      deadlineDay: 6,
    },
  },
];

export function cloneCapacityInput(input: CapacityInput): CapacityInput {
  return {
    ...input,
    days: input.days.map((day) => ({
      ...day,
      shift: day.shift ? { ...day.shift } : null,
      classes: day.classes ? { ...day.classes } : null,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Formatting helpers                                                  */
/* ------------------------------------------------------------------ */

/** 0 -> "0m", 45 -> "45m", 60 -> "1h", 95 -> "1h 35m", -30 -> "-30m". */
export function formatMinutes(minutes: number): string {
  const rounded = Math.round(minutes);
  const sign = rounded < 0 ? "-" : "";
  const abs = Math.abs(rounded);
  const hours = Math.floor(abs / 60);
  const rest = abs % 60;
  if (hours === 0) return `${sign}${rest}m`;
  if (rest === 0) return `${sign}${hours}h`;
  return `${sign}${hours}h ${rest}m`;
}

/** Minutes after midnight -> "HH:MM" for <input type="time">. */
export function minutesToTimeString(minutes: number): string {
  const value = timeOfDay(minutes);
  const hours = Math.floor(value / 60);
  const rest = value % 60;
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

/** "HH:MM" -> minutes after midnight, or null when unparseable. */
export function parseTimeString(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}
