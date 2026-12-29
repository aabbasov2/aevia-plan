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

export type FirstPlanStrategy = "balanced" | "light" | "deadline";
export type FirstPlanAlternative = {
  id: FirstPlanStrategy; label: string; note: string;
  blocks: PlannedBlock[]; totalMinutes: number; scheduledMinutes: number;
  unscheduledMinutes: number; daysUsed: number; finishAt?: string;
};

/**
 * First-plan alternatives. Unlike buildPlan's earliest-slot fill (right for
 * replanning a week), a first plan must read sensibly: work is spread across
 * the days up to the deadline with a per-day cap, realistic session lengths,
 * real breaks, and lunch/fixed events respected. Preview blocks are exact.
 */
export function buildFirstPlanAlternatives(
  task: Task, events: CalendarEvent[],
  preferences: PlannerPreferences = DEFAULT_PLANNER_PREFERENCES,
  now = new Date()
): FirstPlanAlternative[] {
  const win = effectiveWindow(preferences);
  const total = Math.max(0, Math.round(task.durationMinutes));
  const stated = task.deadline ? new Date(task.deadline) : null;
  const deadline = stated && stated > now ? stated : null;
  // Weekdays from today (or next Monday) through the deadline day.
  let cursor = startOfDay(now);
  if (!deadline && (cursor.getDay() === 0 || cursor.getDay() === 6)) cursor = startOfDay(planningWeekStart(now));
  const lastDay = deadline ? startOfDay(deadline) : addDays(cursor, 6);
  const days: Date[] = [];
  for (let d = new Date(cursor); d <= lastDay && days.length < 20; d = addDays(d, 1)) {
    if (d.getDay() >= 1 && d.getDay() <= 5) days.push(new Date(d));
  }
  if (!days.length && deadline) days.push(startOfDay(deadline));
  if (!days.length) days.push(cursor);
  const rangeEnd = addDays(days[days.length - 1], 1).getTime();
  const breakMinutes = Math.max(20, preferences.bufferMinutes);
  const baseOccupied = expandCalendarEventOccurrences(events, days[0].getTime(), rangeEnd)
    .map((o) => ({ start: addMinutes(new Date(o.start), -preferences.bufferMinutes), end: addMinutes(new Date(o.end), preferences.bufferMinutes) }));
  if (preferences.lunchEnabled !== false && preferences.lunchMode !== "off" && preferences.lunchDurationMinutes > 0) {
    for (const day of days) {
      const hasLunch = events.some((e) => e.kind === "lunch" && !e.cancelled && startOfDay(new Date(e.start)).getTime() === day.getTime());
      if (hasLunch) continue;
      const startMin = preferences.lunchMode === "fixed" ? preferences.lunchStartMinutes
        : (preferences.lunchWindowEndMinutes ?? 15 * 60) - preferences.lunchDurationMinutes;
      if (startMin < win.end && startMin + preferences.lunchDurationMinutes > win.start) {
        baseOccupied.push({ start: addMinutes(day, startMin), end: addMinutes(day, startMin + preferences.lunchDurationMinutes) });
      }
    }
  }
  const configs: Record<FirstPlanStrategy, { label: string; cap: number; ideal: number; session: number; preferred: number }> = {
    balanced: { label: "Balanced", cap: 120, ideal: 60, session: 75, preferred: 9 * 60 + 30 },
    light: { label: "Light", cap: 45, ideal: 45, session: 50, preferred: 10 * 60 },
    deadline: { label: "Deadline-safe", cap: 150, ideal: 90, session: 90, preferred: 15 * 60 },
  };
  return (Object.keys(configs) as FirstPlanStrategy[]).map((id) => {
    const cfg = configs[id];
    // Deadline-safe keeps the deadline day as buffer when there is room.
    let eligible = id === "deadline" && deadline && days.length >= 4 ? days.slice(0, -1) : days;
    if (total > cfg.cap * eligible.length && eligible.length < days.length) eligible = days;
    // Exclude days with no realistic session left (e.g. signup at 21:08
    // with a 20:00 day end): allocating to today then failing to place it
    // silently dropped an hour instead of spreading it over Wed-Fri.
    const usable = eligible.filter((day) => {
      const dayStart = addMinutes(day, win.start).getTime();
      const dayEnd = addMinutes(day, win.end).getTime();
      const from = Math.max(dayStart, now.getTime());
      const to = Math.min(dayEnd, deadline?.getTime() ?? dayEnd);
      return to - from >= 45 * 60_000;
    });
    if (usable.length && total <= cfg.cap * usable.length) eligible = usable;
    const target = Math.min(total, cfg.cap * eligible.length);
    const activeCount = Math.max(1, Math.min(eligible.length, Math.ceil(target / cfg.ideal)));
    const active = Array.from({ length: activeCount }, (_, i) => eligible[Math.floor((i * eligible.length) / activeCount)]);
    const base = Math.floor(target / activeCount / SLOT) * SLOT;
    let remainder = target - base * activeCount;
    const allocations = active.map(() => {
      const extra = Math.min(SLOT, Math.max(0, remainder)); remainder -= extra;
      return Math.min(cfg.cap, base + extra);
    });
    // Any remainder the cap/rounding dropped goes to the first day with room.
    let leftover = target - allocations.reduce((s, a) => s + a, 0);
    for (let i = 0; i < allocations.length && leftover > 0; i += 1) {
      const add = Math.min(leftover, cfg.cap - allocations[i]); allocations[i] += add; leftover -= add;
    }
    const occupied = baseOccupied.map((o) => ({ ...o }));
    const blocks: PlannedBlock[] = [];
    active.forEach((day, dayIndex) => {
      let remainingDay = allocations[dayIndex];
      let sessionIndex = 0;
      while (remainingDay > 0) {
        const sessionsLeft = Math.ceil(remainingDay / cfg.session);
        const minutes = Math.min(remainingDay, Math.ceil(remainingDay / sessionsLeft / SLOT) * SLOT);
        let best: Date | null = null; let bestScore = Infinity;
        for (let minute = win.start; minute + minutes <= win.end; minute += SLOT) {
          const slotStart = addMinutes(day, minute);
          const slotEnd = addMinutes(slotStart, minutes);
          if (slotStart < now || (deadline && slotEnd > deadline) || overlaps(slotStart, slotEnd, occupied)) continue;
          const score = Math.abs(minute - (cfg.preferred + sessionIndex * 180));
          if (score < bestScore) { bestScore = score; best = slotStart; }
        }
        if (!best) break;
        blocks.push({ task, start: best.toISOString(), durationMinutes: minutes });
        occupied.push({ start: addMinutes(best, -breakMinutes), end: addMinutes(best, minutes + breakMinutes) });
        remainingDay -= minutes; sessionIndex += 1;
      }
    });
    blocks.sort((a, b) => a.start.localeCompare(b.start));
    const scheduled = blocks.reduce((s, b) => s + b.durationMinutes, 0);
    const daysUsed = new Set(blocks.map((b) => startOfDay(new Date(b.start)).getTime())).size;
    const finish = blocks.length ? addMinutes(new Date(blocks[blocks.length - 1].start), blocks[blocks.length - 1].durationMinutes) : undefined;
    const note = id === "balanced" ? `Spread over ${daysUsed || activeCount} day${daysUsed === 1 ? "" : "s"}, max ${cfg.cap / 60}h a day.`
      : id === "light" ? "One short session a day. Anything that does not fit stays visible, not crammed in."
      : deadline ? "Finishes before the deadline day when capacity allows, leaving it as buffer."
      : "Concentrated sessions, finished sooner.";
    return { id, label: cfg.label, note, blocks, totalMinutes: total, scheduledMinutes: scheduled,
      unscheduledMinutes: Math.max(0, total - scheduled), daysUsed, finishAt: finish?.toISOString() };
  });
}

export function overlaps(
  start: Date,
  end: Date,
  intervals: Array<{ start: Date; end: Date }>
) {
  return intervals.some((interval) => start < interval.end && end > interval.start);
}

export { MAX_FOCUS_BLOCK_MINUTES, MIN_FOCUS_BLOCK_MINUTES };
