import { addDays, startOfDay } from "date-fns";
import type { CalendarEvent, PlannerPreferences, PlanHealth, Task } from "./types.ts";
import { DEFAULT_PLANNER_PREFERENCES } from "./preferences.ts";
import {
  effectiveWindows,
  plannerBufferMinutes,
  planningWeekStart,
  scheduledTaskMinutes,
  unionClippedMinutes,
} from "./planner.ts";
import { expandCalendarEventOccurrences } from "./calendar-conflicts.ts";

/**
 * Shared capacity maths for plan health / Today / metrics. One definition,
 * matching the planner: expanded recurring occurrences (in-progress and
 * overnight included), blocking events only, interval-union (overlaps count
 * once), clipped to the effective work windows (sleep guardrail and
 * overnight shifts included), lunch reserved the same way the planner
 * reserves it, and the transition buffer expanded around commitments.
 */

type MsInterval = { start: number; end: number };

function windowIntervals(preferences: PlannerPreferences, days: Date[]): MsInterval[] {
  const windows = effectiveWindows(preferences);
  return days.flatMap((day) =>
    windows.map((w) => ({
      start: startOfDay(day).getTime() + w.start * 60_000,
      end: startOfDay(day).getTime() + w.end * 60_000,
    }))
  );
}

function lunchReserveIntervals(
  preferences: PlannerPreferences,
  days: Date[],
  occupied: MsInterval[],
  lunchOccurrences: MsInterval[]
): MsInterval[] {
  if (preferences.lunchEnabled === false || preferences.lunchMode === "off" || !(preferences.lunchDurationMinutes > 0)) {
    return [];
  }
  const reserves: MsInterval[] = [];
  for (const day of days) {
    const dayStart = startOfDay(day).getTime();
    const dayEnd = dayStart + 86_400_000;
    if (lunchOccurrences.some((o) => o.start < dayEnd && o.end > dayStart)) continue;
    const startMin = preferences.lunchMode === "fixed"
      ? preferences.lunchStartMinutes
      : (preferences.lunchWindowEndMinutes ?? 15 * 60) - preferences.lunchDurationMinutes;
    const reserve = {
      start: dayStart + startMin * 60_000,
      end: dayStart + (startMin + preferences.lunchDurationMinutes) * 60_000,
    };
    // Same rule as the planner: no phantom lunch inside a commitment.
    if (occupied.some((o) => reserve.start < o.end && reserve.end > o.start)) continue;
    reserves.push(reserve);
  }
  return reserves;
}

export type CapacitySnapshot = {
  /** Effective window minutes from `now` (all windows when now is before them). */
  capacityMinutes: number;
  /** Window minutes not occupied by commitments, task blocks, lunch or buffer. */
  availableMinutes: number;
  /** Union of task-block minutes inside the windows (no buffer). */
  scheduledTaskMinutes: number;
};

export function capacityForDays(
  events: CalendarEvent[],
  preferences: PlannerPreferences,
  days: Date[],
  now: Date
): CapacitySnapshot {
  const windows = windowIntervals(preferences, days);
  if (!windows.length) return { capacityMinutes: 0, availableMinutes: 0, scheduledTaskMinutes: 0 };
  const rangeStart = Math.min(...windows.map((w) => w.start));
  const rangeEnd = Math.max(...windows.map((w) => w.end));
  const bufferMs = plannerBufferMinutes(preferences) * 60_000;
  const occurrences = expandCalendarEventOccurrences(events, rangeStart - 86_400_000, rangeEnd);
  const expanded = occurrences.map((o) => ({ start: o.start - bufferMs, end: o.end + bufferMs }));
  const lunchOccurrences = occurrences
    .filter((o) => o.event.kind === "lunch")
    .map((o) => ({ start: o.start, end: o.end }));
  const reserves = lunchReserveIntervals(preferences, days, expanded, lunchOccurrences);
  const occupied = [...expanded, ...reserves];
  const taskIntervals = occurrences
    .filter((o) => o.event.kind === "task")
    .map((o) => ({ start: o.start, end: o.end }));

  let capacityMinutes = 0;
  let occupiedMinutes = 0;
  let scheduledTask = 0;
  for (const win of windows) {
    const from = Math.max(win.start, now.getTime());
    if (win.end <= from) continue;
    capacityMinutes += (win.end - from) / 60_000;
    occupiedMinutes += unionClippedMinutes(occupied, from, win.end);
    scheduledTask += unionClippedMinutes(taskIntervals, from, win.end);
  }
  return {
    capacityMinutes,
    availableMinutes: Math.max(0, capacityMinutes - occupiedMinutes),
    scheduledTaskMinutes: scheduledTask,
  };
}

/** Available focus minutes for the rest of today, planner-consistent. */
export function availableMinutesToday(
  events: CalendarEvent[],
  preferences: PlannerPreferences = DEFAULT_PLANNER_PREFERENCES,
  now = new Date()
): number {
  // Yesterday's overnight window can still be running this morning.
  return capacityForDays(events, preferences, [addDays(now, -1), now], now).availableMinutes;
}

function weekSnapshot(tasks: Task[], events: CalendarEvent[], preferences: PlannerPreferences, now: Date) {
  const ws = planningWeekStart(now);
  const days = Array.from({ length: 5 }, (_, i) => addDays(ws, i));
  const windows = windowIntervals(preferences, days);
  const weekEndMs = windows.length
    ? Math.max(...windows.map((w) => w.end))
    : addDays(ws, 5).getTime();
  const capacity = capacityForDays(events, preferences, days, now);

  const activeTasks = tasks.filter(
    (t) => !t.completed && (!t.deadline || new Date(t.deadline).getTime() <= weekEndMs)
  );
  let remainingMinutes = 0;
  for (const t of activeTasks) {
    const deadline = t.deadline ? new Date(t.deadline) : null;
    const clip = deadline && deadline > now && deadline.getTime() < weekEndMs
      ? deadline
      : new Date(weekEndMs);
    const credited = Math.min(
      scheduledTaskMinutes(events, t.id, now, clip),
      t.durationMinutes
    );
    remainingMinutes += Math.max(0, t.durationMinutes - credited);
  }
  return { ...capacity, remainingMinutes, weekEndMs };
}

export function derivePlanHealth(
  tasks: Task[],
  events: CalendarEvent[],
  preferences: PlannerPreferences = DEFAULT_PLANNER_PREFERENCES,
  now = new Date()
): PlanHealth {
  const snap = weekSnapshot(tasks, events, preferences, now);
  const remainingHours = round1(snap.remainingMinutes / 60);
  const availableHours = round1(snap.availableMinutes / 60);
  const scheduledHours = round1(snap.scheduledTaskMinutes / 60);

  if (snap.remainingMinutes > snap.availableMinutes + 0.5) {
    return {
      state: "wont-fit",
      shortfallHours: round1((snap.remainingMinutes - snap.availableMinutes) / 60),
      deadlineLabel: "Friday",
    };
  }
  if (snap.remainingMinutes > 0.5) {
    // remainingMinutes is already net of scheduled blocks, so the
    // unscheduled amount IS the remaining amount (previously scheduled was
    // subtracted a second time, understating it).
    return {
      state: "needs-attention",
      remainingHours,
      scheduledHours,
      unscheduledHours: remainingHours,
    };
  }
  return {
    state: "on-track",
    remainingHours: Math.max(remainingHours, 0),
    availableHours,
  };
}

function round1(n: number) {
  return Math.round(n * 10) / 10;
}

export function deriveMetrics(
  tasks: Task[],
  events: CalendarEvent[],
  preferences: PlannerPreferences = DEFAULT_PLANNER_PREFERENCES,
  now = new Date()
) {
  const health = derivePlanHealth(tasks, events, preferences, now);
  const snap = weekSnapshot(tasks, events, preferences, now);
  return {
    availableHours: round1(snap.availableMinutes / 60),
    // Task blocks only — meetings/lunch are not "scheduled" task time.
    scheduledHours: round1(snap.scheduledTaskMinutes / 60),
    remainingHours: round1(snap.remainingMinutes / 60),
    health,
  };
}
