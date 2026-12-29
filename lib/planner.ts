import { addDays, addMinutes, isBefore, startOfDay } from "date-fns";
import type { CalendarEvent, PlannerPreferences, Task } from "./types.ts";
import { weekStart } from "./time.ts";
import { DEFAULT_PLANNER_PREFERENCES } from "./preferences.ts";
import { expandCalendarEventOccurrences, isBlockingCalendarEvent } from "./calendar-conflicts.ts";

const SLOT = 10;
const MAX_FOCUS_BLOCK_MINUTES = 120;
const MIN_FOCUS_BLOCK_MINUTES = 45;

export type PlanRun = {
  scheduledTaskCount: number;
  scheduledMinutes: number;
  unscheduled: string[];
};

type PlannedBlock = {
  task: Task;
  start: string;
  durationMinutes: number;
};

/** Work window clamped by the optional sleep guardrail. */
export function effectiveWindow(preferences: PlannerPreferences) {
  let start = preferences.workStartMinutes;
  let end = preferences.workEndMinutes;
  const { sleepStartMinutes: ss, sleepEndMinutes: se } = preferences;
  if (typeof se === "number" && se > 0 && se < end) start = Math.max(start, se);
  if (typeof ss === "number" && ss > start && ss < 24 * 60) end = Math.min(end, ss);
  return { start, end: Math.max(end, start) };
}
export function planningWeekStart(now: Date) {
  const currentWeek = weekStart(now);
  return now.getDay() === 0 || now.getDay() === 6
    ? addDays(currentWeek, 7)
    : currentWeek;
}

export function buildPlan(
  tasks: Task[],
  events: CalendarEvent[],
  preferences: PlannerPreferences = DEFAULT_PLANNER_PREFERENCES,
  now = new Date(),
  targetWeek = planningWeekStart(now)
) {
  const ws = weekStart(targetWeek);
  const isCurrentWeek = ws.getTime() === weekStart(now).getTime();
  const weekStartAt = startOfDay(ws).getTime();
  const weekEndAt = addDays(ws, 7).getTime();
  const occupied = expandCalendarEventOccurrences(events, weekStartAt, weekEndAt).map((occurrence) => ({
    start: addMinutes(new Date(occurrence.start), -preferences.bufferMinutes),
    end: addMinutes(new Date(occurrence.end), preferences.bufferMinutes),
  }));
  const win = effectiveWindow(preferences);
  if (preferences.lunchEnabled !== false && preferences.lunchMode !== "off" && preferences.lunchDurationMinutes > 0) {
    for (let day = 0; day < 5; day += 1) {
      const dayStart = startOfDay(addDays(ws, day));
      const hasLunchEvent = events.some((e) => e.kind === "lunch" && !e.cancelled && startOfDay(new Date(e.start)).getTime() === dayStart.getTime());
      if (hasLunchEvent) continue; // placed lunch already occupies capacity
      // Fixed: block exact time. Flexible: reserve the duration at the end of
      // the lunch window so tasks cannot eat lunch, but can use 13:00 itself.
      const startMin = preferences.lunchMode === "fixed" ? preferences.lunchStartMinutes
        : (preferences.lunchWindowEndMinutes ?? 15 * 60) - preferences.lunchDurationMinutes;
      const lunchStart = addMinutes(dayStart, startMin);
      occupied.push({ start: lunchStart, end: addMinutes(lunchStart, preferences.lunchDurationMinutes) });
    }
  }
  const blocks: PlannedBlock[] = [];
  const unscheduled: string[] = [];
  const scheduledByTask = new Map<string, number>();
  for (const event of events) {
    if (isBlockingCalendarEvent(event) && event.taskId && new Date(event.start) >= now) {
      scheduledByTask.set(
        event.taskId,
        (scheduledByTask.get(event.taskId) ?? 0) + event.durationMinutes
      );
    }
  }

  const candidates = [...tasks]
    .filter((task) => !task.completed)
    .sort((a, b) => {
      const aDeadline = a.deadline ? new Date(a.deadline).getTime() : Number.MAX_SAFE_INTEGER;
      const bDeadline = b.deadline ? new Date(b.deadline).getTime() : Number.MAX_SAFE_INTEGER;
      return aDeadline - bDeadline;
    });

  for (const task of candidates) {
    let remaining = Math.max(0, task.durationMinutes - (scheduledByTask.get(task.id) ?? 0));
    if (remaining === 0) continue;

    const fallbackDeadline = addMinutes(
      startOfDay(addDays(ws, 4)),
      win.end
    );
    const firstPlanningSlot = addMinutes(
      startOfDay(ws),
      win.start
    );
    const earliestPlanningTime = isCurrentWeek && now > firstPlanningSlot
      ? now
      : firstPlanningSlot;
    const statedDeadline = task.deadline ? new Date(task.deadline) : null;
    // An overdue deadline remains visible on the task, but it must not make
    // the task permanently impossible to place. Replan overdue work into the
    // earliest available future space instead.
    const schedulingDeadline =
      statedDeadline && statedDeadline > earliestPlanningTime
        ? statedDeadline
        : fallbackDeadline;

    const savedSessionPreference = task.splitPreference ? task.focusBlockMinutes : undefined;
    const requestedSession = Math.min(remaining, savedSessionPreference ?? remaining, MAX_FOCUS_BLOCK_MINUTES);
    const maximumSession = Math.max(Math.min(remaining, MIN_FOCUS_BLOCK_MINUTES), requestedSession);
    while (remaining > 0) {
      let sessionCount = Math.ceil(remaining / maximumSession);
      if (sessionCount > 1 && remaining / sessionCount < MIN_FOCUS_BLOCK_MINUTES) sessionCount -= 1;
      const sessionMinutes = sessionCount > 1
        ? Math.ceil((remaining / sessionCount) / SLOT) * SLOT
        : remaining;
      const requiredMinutes = Math.min(remaining, sessionMinutes);
      let placed: Date | null = null;

      for (let day = 0; day < 5 && !placed; day += 1) {
        const dayStart = startOfDay(addDays(ws, day));
        const earliest = isCurrentWeek && day === now.getDay() - 1
          ? Math.max(win.start, now.getHours() * 60 + now.getMinutes())
          : win.start;
        for (let minute = Math.ceil(earliest / SLOT) * SLOT; minute + requiredMinutes <= win.end; minute += SLOT) {
          const slotStart = addMinutes(dayStart, minute);
          const slotEnd = addMinutes(slotStart, requiredMinutes);
          if (isBefore(schedulingDeadline, slotEnd) || overlaps(slotStart, slotEnd, occupied)) continue;
          placed = slotStart;
          break;
        }
      }

      if (!placed) break;
      blocks.push({ task, start: placed.toISOString(), durationMinutes: requiredMinutes });
      occupied.push({
        start: addMinutes(placed, -preferences.bufferMinutes),
        end: addMinutes(placed, requiredMinutes + preferences.bufferMinutes),
      });
      remaining -= requiredMinutes;
    }
    if (remaining > 0) unscheduled.push(task.id);
  }

  return { blocks, unscheduled };
}

export function overlaps(
  start: Date,
  end: Date,
  intervals: Array<{ start: Date; end: Date }>
) {
  return intervals.some((interval) => start < interval.end && end > interval.start);
}

export { MAX_FOCUS_BLOCK_MINUTES, MIN_FOCUS_BLOCK_MINUTES };
