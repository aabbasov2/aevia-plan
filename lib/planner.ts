import { addDays, addMinutes, isBefore, startOfDay } from "date-fns";
import type { CalendarEvent, PlannerPreferences, Task } from "./types.ts";
import { weekStart } from "./time.ts";
import { DEFAULT_PLANNER_PREFERENCES } from "./preferences.ts";
import { expandCalendarEventOccurrences } from "./calendar-conflicts.ts";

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

export type MinuteInterval = { start: number; end: number };

const DAY_MINUTES = 24 * 60;
const normMinute = (value: number) => ((Math.round(value) % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;

/**
 * Work window(s) minus the sleep guardrail, as intervals in minutes after
 * midnight of the planning day. Ends may exceed 1440 for an overnight work
 * window (22:00-06:00 => [{1320, 1800}]). A midday sleep (nap 13:00-14:00)
 * splits the day into two windows instead of deleting the morning, and sleep
 * covering the whole window yields no windows at all. Sleep start == end is
 * treated as no guardrail (zero length), not 24h of sleep.
 */
export function effectiveWindows(preferences: PlannerPreferences): MinuteInterval[] {
  const start = normMinute(preferences.workStartMinutes);
  let end = normMinute(preferences.workEndMinutes);
  if (end === start) return [];
  if (end < start) end += DAY_MINUTES; // overnight shift
  let windows: MinuteInterval[] = [{ start, end }];
  const { sleepStartMinutes: ss, sleepEndMinutes: se } = preferences;
  if (typeof ss === "number" && typeof se === "number" && Number.isFinite(ss) && Number.isFinite(se)) {
    const sleepStart = normMinute(ss);
    let sleepEnd = normMinute(se);
    if (sleepEnd !== sleepStart) {
      if (sleepEnd < sleepStart) sleepEnd += DAY_MINUTES;
      for (const shift of [-DAY_MINUTES, 0, DAY_MINUTES]) {
        const cut = { start: sleepStart + shift, end: sleepEnd + shift };
        windows = windows.flatMap((w) => {
          if (cut.end <= w.start || cut.start >= w.end) return [w];
          const parts: MinuteInterval[] = [];
          if (cut.start > w.start) parts.push({ start: w.start, end: cut.start });
          if (cut.end < w.end) parts.push({ start: cut.end, end: w.end });
          return parts;
        });
      }
    }
  }
  return windows.filter((w) => w.end > w.start);
}

/** First effective window (legacy single-window view of effectiveWindows). */
export function effectiveWindow(preferences: PlannerPreferences) {
  return effectiveWindows(preferences)[0] ?? { start: normMinute(preferences.workStartMinutes), end: normMinute(preferences.workStartMinutes) };
}

export function plannerBufferMinutes(preferences: PlannerPreferences) {
  return Number.isFinite(preferences.bufferMinutes) ? Math.max(0, preferences.bufferMinutes) : 0;
}

/** Union length (minutes) of ms intervals clipped to [fromMs, toMs]. */
export function unionClippedMinutes(intervals: Array<{ start: number; end: number }>, fromMs: number, toMs: number) {
  const clipped = intervals
    .map((i) => ({ start: Math.max(i.start, fromMs), end: Math.min(i.end, toMs) }))
    .filter((i) => i.end > i.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  let totalMs = 0;
  let cursor = -Infinity;
  for (const interval of clipped) {
    const start = Math.max(interval.start, cursor);
    if (interval.end > start) totalMs += interval.end - start;
    cursor = Math.max(cursor, interval.end);
  }
  return totalMs / 60_000;
}

/**
 * Minutes of a task already covered by existing blocks: union of expanded
 * occurrences of kind "task" only (a meeting with a taskId does not satisfy
 * the task), overlaps counted once, clipped to the deadline so a block after
 * the deadline cannot satisfy it. A block in progress at `now` credits its
 * elapsed part too; wholly past blocks credit nothing.
 */
export function scheduledTaskMinutes(
  events: CalendarEvent[],
  taskId: string,
  now: Date,
  deadline?: Date | null
) {
  const clipEnd = deadline && deadline > now ? deadline.getTime() : Number.POSITIVE_INFINITY;
  const rangeEnd = Number.isFinite(clipEnd) ? clipEnd : now.getTime() + 366 * 86_400_000;
  const own = events.filter((e) => e.kind === "task" && e.taskId === taskId);
  const occurrences = expandCalendarEventOccurrences(own, now.getTime() - 2 * 86_400_000, rangeEnd)
    .filter((o) => o.end > now.getTime());
  // Straddling intervals keep their elapsed part: clip from -inf, but the
  // o.end > now filter above already dropped wholly-past blocks.
  return unionClippedMinutes(occurrences, Number.NEGATIVE_INFINITY, clipEnd);
}

/**
 * Lunch placement that respects recurring events (occurrences are expanded,
 * so a daily 11:30-15:00 shift blocks lunch Tue-Fri, not just Monday).
 * Fixed mode returns the exact preferred start or null on conflict instead
 * of silently moving; flexible mode searches the lunch window on a 5-minute
 * grid nearest the preferred start. Returns null when no lunch fits — the
 * caller must surface that, not place lunch inside a shift.
 */
export function findLunchStart(
  preferredStart: Date,
  day: Date,
  preferences: PlannerPreferences,
  events: CalendarEvent[]
): Date | null {
  const dayStart = startOfDay(day);
  const flexible = preferences.lunchMode !== "fixed";
  const windowStartMin = flexible ? preferences.lunchWindowStartMinutes ?? 11 * 60 + 30 : preferences.workStartMinutes;
  const windowEndMin = flexible ? preferences.lunchWindowEndMinutes ?? 15 * 60 : preferences.workEndMinutes;
  const durationMs = preferences.lunchDurationMinutes * 60_000;
  if (!(durationMs > 0)) return null;
  const bufferMs = plannerBufferMinutes(preferences) * 60_000;
  const occupied = expandCalendarEventOccurrences(
    events,
    dayStart.getTime() - 86_400_000,
    addDays(dayStart, 2).getTime()
  ).map((o) => ({ start: o.start - bufferMs, end: o.end + bufferMs }));
  const isAvailable = (startMs: number) => {
    const endMs = startMs + durationMs;
    if (startMs < dayStart.getTime() + windowStartMin * 60_000) return false;
    if (endMs > dayStart.getTime() + windowEndMin * 60_000) return false;
    return !occupied.some((o) => startMs < o.end && endMs > o.start);
  };
  if (!flexible) return isAvailable(preferredStart.getTime()) ? preferredStart : null;
  for (let offset = 0; offset <= 12 * 60; offset += 5) {
    const candidates = offset === 0
      ? [preferredStart.getTime()]
      : [preferredStart.getTime() + offset * 60_000, preferredStart.getTime() - offset * 60_000];
    const found = candidates.find(isAvailable);
    if (found !== undefined) return new Date(found);
  }
  return null;
}
export function planningWeekStart(now: Date) {
  const currentWeek = weekStart(now);
  return now.getDay() === 0 || now.getDay() === 6
    ? addDays(currentWeek, 7)
    : currentWeek;
}

export type BuildPlanResult = {
  blocks: PlannedBlock[];
  /** Task ids that could not be fully placed before their deadline. */
  unscheduled: string[];
  /** Unplaced minutes per unscheduled task (the overflow, quantified). */
  unscheduledMinutesByTask: Record<string, number>;
  /**
   * Task ids placed after their stated deadline. Only overdue / already
   * unmeetable deadlines are replanned late; a future deadline that cannot
   * hold the work reports unscheduled instead of silently slipping.
   * Callers MUST surface this — empty `unscheduled` no longer means on time.
   */
  late: string[];
  /** Minutes placed after the stated deadline, per late task. */
  lateMinutesByTask: Record<string, number>;
};

const MIN_EMITTED_REMAINDER_MINUTES = 25;

export function buildPlan(
  tasks: Task[],
  events: CalendarEvent[],
  preferences: PlannerPreferences = DEFAULT_PLANNER_PREFERENCES,
  now = new Date(),
  targetWeek = planningWeekStart(now)
): BuildPlanResult {
  const ws = weekStart(targetWeek);
  const isCurrentWeek = ws.getTime() === weekStart(now).getTime();
  const weekStartAt = startOfDay(ws).getTime();
  const weekEndAt = addDays(ws, 8).getTime(); // +1: Friday overnight window
  const buffer = plannerBufferMinutes(preferences);
  const occurrences = expandCalendarEventOccurrences(events, weekStartAt - 86_400_000, weekEndAt);
  const occupied = occurrences.map((occurrence) => ({
    start: addMinutes(new Date(occurrence.start), -buffer),
    end: addMinutes(new Date(occurrence.end), buffer),
  }));
  const windows = effectiveWindows(preferences);
  if (preferences.lunchEnabled !== false && preferences.lunchMode !== "off" && preferences.lunchDurationMinutes > 0) {
    for (let day = 0; day < 5; day += 1) {
      const dayStart = startOfDay(addDays(ws, day));
      const dayEnd = addDays(dayStart, 1);
      // Expanded occurrences: a recurring lunch counts every day, and a
      // recurring shift blocks the reserve Tue-Fri, not just on its base day.
      const hasLunchEvent = occurrences.some(
        (o) => o.event.kind === "lunch" && o.start < dayEnd.getTime() && o.end > dayStart.getTime()
      );
      if (hasLunchEvent) continue; // placed lunch already occupies capacity
      // Fixed: block exact time. Flexible: reserve the duration at the end of
      // the lunch window so tasks cannot eat lunch, but can use 13:00 itself.
      const startMin = preferences.lunchMode === "fixed" ? preferences.lunchStartMinutes
        : (preferences.lunchWindowEndMinutes ?? 15 * 60) - preferences.lunchDurationMinutes;
      const lunchStart = addMinutes(dayStart, startMin);
      const lunchEnd = addMinutes(lunchStart, preferences.lunchDurationMinutes);
      // Never reserve lunch inside an existing commitment (e.g. a recurring
      // shift): that time is already occupied, and a phantom lunch inside a
      // shift double-counts capacity.
      if (overlaps(lunchStart, lunchEnd, occupied)) continue;
      occupied.push({ start: lunchStart, end: lunchEnd });
    }
  }
  const blocks: PlannedBlock[] = [];
  const unscheduled: string[] = [];
  const unscheduledMinutesByTask: Record<string, number> = {};
  const late: string[] = [];
  const lateMinutesByTask: Record<string, number> = {};

  const candidates = [...tasks]
    .filter((task) => !task.completed)
    .sort((a, b) => {
      const aDeadline = a.deadline ? new Date(a.deadline).getTime() : Number.MAX_SAFE_INTEGER;
      const bDeadline = b.deadline ? new Date(b.deadline).getTime() : Number.MAX_SAFE_INTEGER;
      return aDeadline - bDeadline;
    });

  const lastWindowEnd = windows.length ? windows[windows.length - 1].end : normMinute(preferences.workEndMinutes);
  const firstWindowStart = windows.length ? windows[0].start : normMinute(preferences.workStartMinutes);

  for (const task of candidates) {
    const statedDeadline = task.deadline ? new Date(task.deadline) : null;
    const credited = scheduledTaskMinutes(events, task.id, now, statedDeadline);
    let remaining = Math.max(0, task.durationMinutes - credited);
    if (remaining === 0) continue;
    // A sub-minimum remainder after existing blocks is reported, not emitted
    // as a 10-minute block nobody can use.
    if (credited > 0 && remaining < MIN_EMITTED_REMAINDER_MINUTES) {
      unscheduled.push(task.id);
      unscheduledMinutesByTask[task.id] = remaining;
      continue;
    }

    const fallbackDeadline = addMinutes(startOfDay(addDays(ws, 4)), lastWindowEnd);
    const firstPlanningSlot = addMinutes(startOfDay(ws), firstWindowStart);
    const earliestPlanningTime = isCurrentWeek && now > firstPlanningSlot
      ? now
      : firstPlanningSlot;
    // An overdue (or weekend, when planning rolls to Monday) deadline must
    // not make the task permanently impossible to place: replan into the
    // earliest future space, but flag it late so callers surface the slip.
    const deadlineAlreadyUnmeetable = Boolean(statedDeadline && statedDeadline <= earliestPlanningTime);
    const schedulingDeadline =
      statedDeadline && !deadlineAlreadyUnmeetable
        ? statedDeadline
        : fallbackDeadline;

    const savedSessionPreference = task.splitPreference ? task.focusBlockMinutes : undefined;
    const requestedSession = Math.min(remaining, savedSessionPreference ?? remaining, MAX_FOCUS_BLOCK_MINUTES);
    const maximumSession = Math.max(Math.min(remaining, MIN_FOCUS_BLOCK_MINUTES), requestedSession);
    let placedForTask = 0;
    while (remaining > 0) {
      let sessionCount = Math.ceil(remaining / maximumSession);
      if (sessionCount > 1 && remaining / sessionCount < MIN_FOCUS_BLOCK_MINUTES) sessionCount -= 1;
      const sessionMinutes = sessionCount > 1
        ? Math.ceil((remaining / sessionCount) / SLOT) * SLOT
        : remaining;
      const preferredMinutes = Math.min(remaining, sessionMinutes);
      // Partial placement beats all-or-nothing: if the full session cannot
      // fit before the deadline / in any gap, retry shorter sessions down
      // to the minimum instead of reporting the whole task unscheduled.
      const attemptSizes = [...new Set([
        preferredMinutes,
        ...[90, 60, MIN_FOCUS_BLOCK_MINUTES].filter((m) => m < preferredMinutes && m <= remaining),
      ])];
      let placed: Date | null = null;
      let requiredMinutes = preferredMinutes;
      for (const attempt of attemptSizes) {
        requiredMinutes = attempt;
        for (let day = 0; day < 5 && !placed; day += 1) {
          const dayStart = startOfDay(addDays(ws, day));
          for (const win of windows) {
            if (placed) break;
            for (let minute = Math.ceil(win.start / SLOT) * SLOT; minute + requiredMinutes <= win.end; minute += SLOT) {
              const slotStart = addMinutes(dayStart, minute);
              const slotEnd = addMinutes(slotStart, requiredMinutes);
              // Never place work in the past (P0 #1).
              if (slotStart < now) continue;
              if (isBefore(schedulingDeadline, slotEnd) || overlaps(slotStart, slotEnd, occupied)) continue;
              placed = slotStart;
              break;
            }
          }
        }
        if (placed) break;
      }

      if (!placed) break;
      blocks.push({ task, start: placed.toISOString(), durationMinutes: requiredMinutes });
      occupied.push({
        start: addMinutes(placed, -buffer),
        end: addMinutes(placed, requiredMinutes + buffer),
      });
      remaining -= requiredMinutes;
      placedForTask += requiredMinutes;
      if (statedDeadline) {
        const lateMs = addMinutes(placed, requiredMinutes).getTime() - Math.max(placed.getTime(), statedDeadline.getTime());
        if (lateMs > 0) lateMinutesByTask[task.id] = (lateMinutesByTask[task.id] ?? 0) + lateMs / 60_000;
      }
    }
    if (remaining > 0) {
      unscheduled.push(task.id);
      unscheduledMinutesByTask[task.id] = remaining;
    }
    if (placedForTask > 0 && (lateMinutesByTask[task.id] ?? 0) > 0) late.push(task.id);
  }

  return { blocks, unscheduled, unscheduledMinutesByTask, late, lateMinutesByTask };
}

export type FirstPlanStrategy = "balanced" | "light" | "deadline";
export type FirstPlanAlternative = {
  id: FirstPlanStrategy; label: string; note: string;
  blocks: PlannedBlock[]; totalMinutes: number; scheduledMinutes: number;
  unscheduledMinutes: number; daysUsed: number; finishAt?: string;
  /** True when the stated deadline is already past, so blocks land after it. */
  afterDeadline: boolean;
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
  const windows = effectiveWindows(preferences);
  const buffer = plannerBufferMinutes(preferences);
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
  const breakMinutes = Math.max(20, buffer);
  const occurrences = expandCalendarEventOccurrences(events, days[0].getTime() - 86_400_000, rangeEnd);
  const baseOccupied = occurrences
    .map((o) => ({ start: addMinutes(new Date(o.start), -buffer), end: addMinutes(new Date(o.end), buffer) }));
  if (preferences.lunchEnabled !== false && preferences.lunchMode !== "off" && preferences.lunchDurationMinutes > 0) {
    for (const day of days) {
      const hasLunch = occurrences.some((o) => o.event.kind === "lunch" && o.start < addDays(day, 1).getTime() && o.end > day.getTime());
      if (hasLunch) continue;
      const startMin = preferences.lunchMode === "fixed" ? preferences.lunchStartMinutes
        : (preferences.lunchWindowEndMinutes ?? 15 * 60) - preferences.lunchDurationMinutes;
      const lunchStart = addMinutes(day, startMin);
      const lunchEnd = addMinutes(lunchStart, preferences.lunchDurationMinutes);
      if (windows.some((w) => startMin < w.end && startMin + preferences.lunchDurationMinutes > w.start)
        && !overlaps(lunchStart, lunchEnd, baseOccupied)) {
        baseOccupied.push({ start: lunchStart, end: lunchEnd });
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
    const usable = eligible.filter((day) =>
      windows.some((w) => {
        const from = Math.max(addMinutes(day, w.start).getTime(), now.getTime());
        const to = Math.min(addMinutes(day, w.end).getTime(), deadline?.getTime() ?? Infinity);
        return to - from >= 45 * 60_000;
      })
    );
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
        for (const win of windows) for (let minute = Math.ceil(win.start / SLOT) * SLOT; minute + minutes <= win.end; minute += SLOT) {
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
      unscheduledMinutes: Math.max(0, total - scheduled), daysUsed, finishAt: finish?.toISOString(),
      afterDeadline: Boolean(stated && stated <= now && scheduled > 0) };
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
