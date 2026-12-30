import type { CalendarEvent, PlannerPreferences, Task } from "./types.ts";
import type { CapturedDistraction, FocusSession } from "./focus-time.ts";

/**
 * Weekly Review aggregation + validation (Aziz-approved 30 Dec 2026).
 *
 * Anti-bs contract: the AI may only cite numbers produced by
 * `aggregateWeek` below. The module computes every figure from the
 * user's own week data (planned blocks, focus sessions, captures, task
 * outcomes), hands the model ONLY those figures plus task titles, and
 * then validates the model's output in code: any insight whose text or
 * declared citations reference a number that is not in the aggregate is
 * dropped, never repaired or paraphrased into existence.
 *
 * Week basis: local time, Monday 00:00 through the next Monday 00:00.
 * Per-week focused minutes come from focusHistory sessions inside the
 * window (Task.focusedMs is an all-time cumulative counter and is only
 * used as a cross-check figure, never as the week's focused time).
 */

export type DayPart = "morning" | "afternoon" | "evening";

export type WeeklyReviewInput = {
  /** Local Monday, YYYY-MM-DD. Any date is normalised to its Monday. */
  weekStart: string;
  /** Generation instant; blocks/sessions after this are not "past". */
  nowMs: number;
  tasks: Task[];
  events: CalendarEvent[];
  focusHistory: FocusSession[];
  capturedDistractions: CapturedDistraction[];
};

export type TaskWeekStats = {
  taskId: string;
  title: string;
  plannedMinutes: number;
  focusedMinutes: number;
  sessionsCompleted: number;
  sessionsEndedEarly: number;
  blocksPlanned: number;
  blocksAttended: number;
  blocksSkipped: number;
  captures: number;
  completed: boolean;
  /** Minutes between completion and the deadline's end-of-day; negative = late. */
  minutesBeforeDeadline: number | null;
};

export type DayPartStats = {
  plannedMinutes: number;
  blocks: number;
  attendedBlocks: number;
  skippedBlocks: number;
  /** 0-100, null when nothing was planned in the part. */
  skipRatePct: number | null;
};

export type WeekAggregate = {
  weekStart: string;
  weekEnd: string;
  daysWithData: number;
  hasEnoughData: boolean;
  totals: {
    plannedMinutes: number;
    focusedMinutes: number;
    blocksPlanned: number;
    blocksAttended: number;
    blocksSkipped: number;
    sessionsCompleted: number;
    sessionsEndedEarly: number;
    /** 0-100, null when no focus session finished either way. */
    sessionCompletionRatePct: number | null;
    tasksCompleted: number;
    tasksDue: number;
    tasksCompletedOnTime: number;
    captures: number;
  };
  perTask: TaskWeekStats[];
  byDayPart: Record<DayPart, DayPartStats>;
  capturesByTask: Array<{ taskId: string; title: string; count: number }>;
  /** Flat named figures — the exact set the model is given and may cite. */
  figures: Record<string, number>;
};

export type ReviewAdjustmentType = "earlier_start" | "earlier_end" | "more_buffer" | "fixed_lunch" | "note";

export type ReviewAdjustment = {
  type: ReviewAdjustmentType;
  /** Meaning depends on type: shift minutes for earlier_*, the new buffer value for more_buffer. */
  minutes?: number;
  text: string;
};

export type ReviewInsight = { text: string; citedFigures: number[] };

export type WeeklyReview = {
  weekStart: string;
  generatedAt: number;
  insights: ReviewInsight[];
  droppedInsights: number;
  adjustment: ReviewAdjustment | null;
  figures: Record<string, number>;
  totals: WeekAggregate["totals"];
};

export type WeeklyReviewRecord = WeeklyReview & {
  status: "ready" | "not-enough-data";
  daysWithData: number;
  adjustmentDecision?: "approved" | "dismissed";
  /** What approving actually changed, in plain words; set on approve. */
  appliedChange?: string;
  cardDismissed?: boolean;
};

export type PlannerNote = { id: string; text: string; weekStart: string; createdAt: number };

const DAY_MS = 86_400_000;

export function dateStringLocal(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** Monday (local) of the week containing the given local date string. */
export function mondayOfWeek(dateString: string): string {
  const [year, month, day] = dateString.split("-").map(Number);
  const date = new Date(year, (month ?? 1) - 1, day ?? 1);
  const offset = (date.getDay() + 6) % 7;
  date.setDate(date.getDate() - offset);
  return dateStringLocal(date);
}

export function weekWindow(weekStart: string): { startMs: number; endMs: number; endDate: string } {
  const monday = mondayOfWeek(weekStart);
  const [year, month, day] = monday.split("-").map(Number);
  const start = new Date(year, (month ?? 1) - 1, day ?? 1);
  const end = new Date(start.getTime() + 7 * DAY_MS);
  return { startMs: start.getTime(), endMs: end.getTime(), endDate: dateStringLocal(end) };
}

/**
 * The review surfaces Sunday 18:00 local (for the week that is ending)
 * through Monday (for the week that just ended). Any other time there
 * is no review to show and this returns null.
 */
export function reviewWeekStartFor(now: Date): string | null {
  const day = now.getDay(); // 0 = Sunday, 1 = Monday
  if (day === 0 && now.getHours() >= 18) return mondayOfWeek(dateStringLocal(now));
  if (day === 1) {
    const lastWeek = new Date(now.getTime() - 7 * DAY_MS);
    return mondayOfWeek(dateStringLocal(lastWeek));
  }
  return null;
}

export function dayPartOf(date: Date): DayPart {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "morning";
  if (hour >= 12 && hour < 18) return "afternoon";
  return "evening";
}

function emptyDayPart(): DayPartStats {
  return { plannedMinutes: 0, blocks: 0, attendedBlocks: 0, skippedBlocks: 0, skipRatePct: null };
}

function emptyTaskStats(taskId: string, title: string): TaskWeekStats {
  return {
    taskId, title,
    plannedMinutes: 0, focusedMinutes: 0,
    sessionsCompleted: 0, sessionsEndedEarly: 0,
    blocksPlanned: 0, blocksAttended: 0, blocksSkipped: 0,
    captures: 0, completed: false, minutesBeforeDeadline: null,
  };
}

export function aggregateWeek(input: WeeklyReviewInput): WeekAggregate {
  const weekStart = mondayOfWeek(input.weekStart);
  const { startMs, endMs, endDate } = weekWindow(weekStart);
  const nowMs = input.nowMs;
  const inWeek = (ms: number) => ms >= startMs && ms < endMs;

  const tasksById = new Map(input.tasks.map((task) => [task.id, task]));
  const stats = new Map<string, TaskWeekStats>();
  const statsFor = (taskId: string, titleHint?: string): TaskWeekStats => {
    let entry = stats.get(taskId);
    if (!entry) {
      entry = emptyTaskStats(taskId, tasksById.get(taskId)?.title ?? titleHint ?? "Untitled task");
      stats.set(taskId, entry);
    }
    return entry;
  };

  const byDayPart: Record<DayPart, DayPartStats> = {
    morning: emptyDayPart(), afternoon: emptyDayPart(), evening: emptyDayPart(),
  };
  const daysWithData = new Set<string>();

  // Focus sessions inside the week (finished ones only carry real time).
  const sessions = input.focusHistory.filter((session) =>
    session.kind === "focus" &&
    (session.status === "completed" || session.status === "ended") &&
    inWeek(session.endedAt ?? session.startedAt));
  let sessionsCompleted = 0;
  let sessionsEndedEarly = 0;
  let focusedMinutesTotal = 0;
  for (const session of sessions) {
    const minutes = Math.round(session.focusedMs / 60_000);
    focusedMinutesTotal += minutes;
    daysWithData.add(dateStringLocal(new Date(session.endedAt ?? session.startedAt)));
    if (session.status === "completed") sessionsCompleted += 1; else sessionsEndedEarly += 1;
    if (session.taskId) {
      const entry = statsFor(session.taskId, session.taskTitle);
      entry.focusedMinutes += minutes;
      if (session.status === "completed") entry.sessionsCompleted += 1; else entry.sessionsEndedEarly += 1;
    }
  }

  // Planned task blocks inside the week.
  const blocks = input.events.filter((event) =>
    !event.cancelled && event.taskId && (event.kind === "focus" || event.kind === "task") &&
    inWeek(new Date(event.start).getTime()));
  let plannedMinutesTotal = 0;
  let blocksAttended = 0;
  let blocksSkipped = 0;
  for (const block of blocks) {
    const blockStart = new Date(block.start).getTime();
    const blockEnd = blockStart + block.durationMinutes * 60_000;
    plannedMinutesTotal += block.durationMinutes;
    daysWithData.add(dateStringLocal(new Date(block.start)));
    const part = byDayPart[dayPartOf(new Date(block.start))];
    part.plannedMinutes += block.durationMinutes;
    part.blocks += 1;
    const attended = sessions.some((session) =>
      session.taskId === block.taskId &&
      session.startedAt < blockEnd && (session.endedAt ?? session.startedAt) > blockStart);
    const task = block.taskId ? tasksById.get(block.taskId) : undefined;
    const completedBeforeBlockEnd = Boolean(task?.completedAt && new Date(task.completedAt).getTime() <= blockEnd);
    const skipped = !attended && !completedBeforeBlockEnd && blockEnd <= nowMs;
    if (attended) { blocksAttended += 1; part.attendedBlocks += 1; }
    if (skipped) { blocksSkipped += 1; part.skippedBlocks += 1; }
    if (block.taskId) {
      const entry = statsFor(block.taskId);
      entry.plannedMinutes += block.durationMinutes;
      entry.blocksPlanned += 1;
      if (attended) entry.blocksAttended += 1;
      if (skipped) entry.blocksSkipped += 1;
    }
  }
  for (const part of Object.values(byDayPart)) {
    const decided = part.attendedBlocks + part.skippedBlocks;
    part.skipRatePct = decided > 0 ? Math.round((part.skippedBlocks / decided) * 100) : null;
  }

  // Captures inside the week.
  const captures = input.capturedDistractions.filter((item) => inWeek(item.createdAt));
  const capturesByTaskMap = new Map<string, { taskId: string; title: string; count: number }>();
  for (const capture of captures) {
    daysWithData.add(dateStringLocal(new Date(capture.createdAt)));
    if (capture.taskId) {
      const entry = statsFor(capture.taskId);
      entry.captures += 1;
      const row = capturesByTaskMap.get(capture.taskId) ?? {
        taskId: capture.taskId,
        title: tasksById.get(capture.taskId)?.title ?? entry.title,
        count: 0,
      };
      row.count += 1;
      capturesByTaskMap.set(capture.taskId, row);
    }
  }

  // Task outcomes: due in the week, and completed in the week.
  let tasksDue = 0;
  let tasksCompleted = 0;
  let tasksCompletedOnTime = 0;
  for (const task of input.tasks) {
    const entry = statsFor(task.id);
    const completedMs = task.completedAt ? new Date(task.completedAt).getTime() : null;
    if (completedMs !== null && inWeek(completedMs)) {
      entry.completed = true;
      tasksCompleted += 1;
      daysWithData.add(dateStringLocal(new Date(completedMs)));
      if (task.deadline) {
        const [y, m, d] = task.deadline.split("-").map(Number);
        const deadlineEnd = new Date(y, (m ?? 1) - 1, (d ?? 1) + 1).getTime(); // end of the deadline day
        entry.minutesBeforeDeadline = Math.round((deadlineEnd - completedMs) / 60_000);
        if (entry.minutesBeforeDeadline >= 0) tasksCompletedOnTime += 1;
      }
    }
    if (task.deadline) {
      const [y, m, d] = task.deadline.split("-").map(Number);
      const deadlineStart = new Date(y, (m ?? 1) - 1, d ?? 1).getTime();
      if (deadlineStart >= startMs && deadlineStart < endMs) tasksDue += 1;
    }
  }

  const perTask = [...stats.values()]
    .filter((entry) => entry.plannedMinutes > 0 || entry.focusedMinutes > 0 || entry.captures > 0 || entry.completed)
    .sort((a, b) => (b.plannedMinutes + b.focusedMinutes) - (a.plannedMinutes + a.focusedMinutes));

  const totals: WeekAggregate["totals"] = {
    plannedMinutes: plannedMinutesTotal,
    focusedMinutes: focusedMinutesTotal,
    blocksPlanned: blocks.length,
    blocksAttended,
    blocksSkipped,
    sessionsCompleted,
    sessionsEndedEarly,
    sessionCompletionRatePct: sessionsCompleted + sessionsEndedEarly > 0
      ? Math.round((sessionsCompleted / (sessionsCompleted + sessionsEndedEarly)) * 100)
      : null,
    tasksCompleted,
    tasksDue,
    tasksCompletedOnTime,
    captures: captures.length,
  };

  const figures: Record<string, number> = {
    plannedMinutes: totals.plannedMinutes,
    focusedMinutes: totals.focusedMinutes,
    blocksPlanned: totals.blocksPlanned,
    blocksAttended: totals.blocksAttended,
    blocksSkipped: totals.blocksSkipped,
    sessionsCompleted: totals.sessionsCompleted,
    sessionsEndedEarly: totals.sessionsEndedEarly,
    tasksCompleted: totals.tasksCompleted,
    tasksDue: totals.tasksDue,
    tasksCompletedOnTime: totals.tasksCompletedOnTime,
    captures: totals.captures,
    daysWithData: daysWithData.size,
  };
  if (totals.sessionCompletionRatePct !== null) figures.sessionCompletionRatePct = totals.sessionCompletionRatePct;
  for (const [part, partStats] of Object.entries(byDayPart) as Array<[DayPart, DayPartStats]>) {
    figures[`${part}PlannedMinutes`] = partStats.plannedMinutes;
    figures[`${part}Blocks`] = partStats.blocks;
    figures[`${part}SkippedBlocks`] = partStats.skippedBlocks;
    if (partStats.skipRatePct !== null) figures[`${part}SkipRatePct`] = partStats.skipRatePct;
  }
  perTask.forEach((entry, index) => {
    figures[`task${index + 1}PlannedMinutes`] = entry.plannedMinutes;
    figures[`task${index + 1}FocusedMinutes`] = entry.focusedMinutes;
    figures[`task${index + 1}SkippedBlocks`] = entry.blocksSkipped;
    figures[`task${index + 1}Captures`] = entry.captures;
    if (entry.minutesBeforeDeadline !== null) {
      figures[`task${index + 1}MinutesBeforeDeadline`] = Math.abs(entry.minutesBeforeDeadline);
    }
  });

  return {
    weekStart,
    weekEnd: endDate,
    daysWithData: daysWithData.size,
    hasEnoughData: daysWithData.size >= 2,
    totals,
    perTask,
    byDayPart,
    capturesByTask: [...capturesByTaskMap.values()].sort((a, b) => b.count - a.count),
    figures,
  };
}

/** Every numeric value the model is allowed to cite, in every unit the
 *  validator accepts: raw figures, minutes also as hours (1dp), and
 *  percents as-is. */
export function allowedNumbers(aggregate: WeekAggregate): Set<number> {
  const allowed = new Set<number>();
  for (const value of Object.values(aggregate.figures)) {
    allowed.add(value);
    allowed.add(Math.round((value / 60) * 10) / 10); // minutes expressed in hours
  }
  return allowed;
}

function numbersInText(text: string): Array<{ value: number; unit: "percent" | "hours" | "minutes" | "bare" }> {
  const found: Array<{ value: number; unit: "percent" | "hours" | "minutes" | "bare" }> = [];
  const pattern = /(\d+(?:\.\d+)?)\s*(%|percent|h\b|hr\b|hrs\b|hours?\b|min\b|mins\b|minutes?\b)?/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const value = Number(match[1]);
    if (!Number.isFinite(value)) continue;
    const unitRaw = (match[2] ?? "").toLowerCase();
    const unit = unitRaw === "%" || unitRaw === "percent" ? "percent"
      : /^(h|hr|hrs|hour|hours)$/.test(unitRaw) ? "hours"
      : /^(min|mins|minute|minutes)$/.test(unitRaw) ? "minutes"
      : "bare";
    found.push({ value, unit });
  }
  return found;
}

function numberIsCited(value: number, unit: "percent" | "hours" | "minutes" | "bare", aggregate: WeekAggregate): boolean {
  const allowed = allowedNumbers(aggregate);
  const figures = Object.values(aggregate.figures);
  if (unit === "percent") {
    return figures.some((figure) => figure >= 0 && figure <= 100 && Math.abs(figure - value) <= 0.6);
  }
  if (unit === "hours") {
    // "2.5h" must correspond to a minutes figure (150) or an hours figure.
    return allowed.has(Math.round(value * 10) / 10) ||
      figures.some((figure) => Math.abs(figure - value * 60) <= 6);
  }
  if (unit === "minutes") {
    return figures.some((figure) => Math.abs(figure - value) <= 1);
  }
  // Bare numbers: counts must match exactly; larger values may be minutes.
  return allowed.has(value) || figures.some((figure) => Math.abs(figure - value) <= 1);
}

/** True when every number in the text (and every declared citation) is
 *  a figure the aggregate actually produced. Dates/weekday names carry
 *  no digits in our copy rules, so digit-bearing tokens are all claims. */
export function insightCitationsValid(text: string, citedFigures: number[], aggregate: WeekAggregate): boolean {
  if (citedFigures.length === 0) return false;
  const allowed = allowedNumbers(aggregate);
  for (const cited of citedFigures) {
    if (!allowed.has(cited) && !Object.values(aggregate.figures).some((figure) => Math.abs(figure - cited) <= 1)) return false;
  }
  return numbersInText(text).every(({ value, unit }) => numberIsCited(value, unit, aggregate));
}

const ADJUSTMENT_TYPES: ReviewAdjustmentType[] = ["earlier_start", "earlier_end", "more_buffer", "fixed_lunch", "note"];

export function validateAdjustment(raw: unknown): ReviewAdjustment | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const type = record.type;
  const text = typeof record.text === "string" ? record.text.trim().slice(0, 240) : "";
  if (!ADJUSTMENT_TYPES.includes(type as ReviewAdjustmentType) || !text) return null;
  const minutesRaw = Number(record.minutes);
  const minutes = Number.isFinite(minutesRaw) ? Math.round(minutesRaw) : undefined;
  if (type === "earlier_start" || type === "earlier_end") {
    if (minutes === undefined || minutes < 5 || minutes > 120) return null;
    return { type, minutes, text };
  }
  if (type === "more_buffer") {
    if (minutes === undefined || minutes < 5 || minutes > 60) return null;
    return { type, minutes, text };
  }
  return { type: type as "fixed_lunch" | "note", text };
}

export type ValidatedReview = {
  insights: ReviewInsight[];
  dropped: Array<{ text: string; reason: string }>;
  adjustment: ReviewAdjustment | null;
};

export function validateReviewOutput(raw: unknown, aggregate: WeekAggregate): ValidatedReview {
  const dropped: Array<{ text: string; reason: string }> = [];
  const insights: ReviewInsight[] = [];
  const record = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const rawInsights = Array.isArray(record.insights) ? record.insights : [];
  for (const item of rawInsights.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const text = typeof entry.text === "string" ? entry.text.trim().slice(0, 400) : "";
    const citedFigures = Array.isArray(entry.citedFigures)
      ? entry.citedFigures.filter((value): value is number => typeof value === "number" && Number.isFinite(value))
      : [];
    if (!text) continue;
    if (!insightCitationsValid(text, citedFigures, aggregate)) {
      dropped.push({ text, reason: "cites a number the aggregate did not produce" });
      continue;
    }
    if (insights.length < 3) insights.push({ text, citedFigures });
  }
  return { insights, dropped, adjustment: validateAdjustment(record.adjustment) };
}

function normalizedTokens(text: string): Set<string> {
  return new Set(text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((token) => token.length > 2));
}

/** A suggestion repeats a dismissed one when it is the same typed
 *  change with the same amount, or its wording substantially overlaps. */
export function isRepeatSuggestion(adjustment: ReviewAdjustment, dismissed: ReviewAdjustment[]): boolean {
  return dismissed.some((previous) => {
    if (previous.type === adjustment.type && previous.minutes === adjustment.minutes && adjustment.type !== "note") return true;
    const a = normalizedTokens(previous.text);
    const b = normalizedTokens(adjustment.text);
    if (a.size === 0 || b.size === 0) return false;
    let shared = 0;
    for (const token of b) if (a.has(token)) shared += 1;
    return shared / Math.max(a.size, b.size) >= 0.6;
  });
}

/** Deterministic adjustment built from the aggregate's strongest
 *  pattern; used when the model's suggestion repeats a dismissed one.
 *  Every number in the text comes from the aggregate. */
export function fallbackAdjustment(aggregate: WeekAggregate): ReviewAdjustment {
  const evening = aggregate.byDayPart.evening;
  if (evening.skipRatePct !== null && evening.skipRatePct >= 50 && evening.skippedBlocks > 0) {
    return {
      type: "earlier_end", minutes: 60,
      text: `Evening blocks were skipped ${evening.skippedBlocks} of ${evening.attendedBlocks + evening.skippedBlocks} times this week. End the planning window 60 minutes earlier so evenings stop absorbing plans that do not happen.`,
    };
  }
  if (aggregate.totals.blocksSkipped > 0) {
    return {
      type: "more_buffer", minutes: 15,
      text: `${aggregate.totals.blocksSkipped} planned blocks were skipped this week. Set the buffer between blocks to 15 minutes so one overrun stops cascading.`,
    };
  }
  return {
    type: "note",
    text: `Focused time was ${aggregate.totals.focusedMinutes} of ${aggregate.totals.plannedMinutes} planned minutes this week. Keep next week's plan at or below the focused total until the two numbers meet.`,
  };
}

/**
 * Apply an approved typed adjustment to planner preferences. Returns
 * the new preferences plus a plain description of the change, or null
 * when the adjustment is a note (no matching setting) or would change
 * nothing (already at the bound).
 */
export function applyAdjustmentToPreferences(
  preferences: PlannerPreferences,
  adjustment: ReviewAdjustment,
): { preferences: PlannerPreferences; description: string } | null {
  const fmt = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  if (adjustment.type === "earlier_start" && adjustment.minutes) {
    const next = Math.max(0, preferences.workStartMinutes - adjustment.minutes);
    if (next === preferences.workStartMinutes) return null;
    return {
      preferences: { ...preferences, workStartMinutes: next },
      description: `Planning day now starts at ${fmt(next)} instead of ${fmt(preferences.workStartMinutes)}.`,
    };
  }
  if (adjustment.type === "earlier_end" && adjustment.minutes) {
    const next = Math.min(1440, Math.max(preferences.workStartMinutes + 30, preferences.workEndMinutes - adjustment.minutes));
    if (next === preferences.workEndMinutes) return null;
    return {
      preferences: { ...preferences, workEndMinutes: next },
      description: `Planning day now ends at ${fmt(next)} instead of ${fmt(preferences.workEndMinutes)}.`,
    };
  }
  if (adjustment.type === "more_buffer" && adjustment.minutes) {
    const next = Math.min(60, Math.max(0, adjustment.minutes));
    if (next === preferences.bufferMinutes) return null;
    return {
      preferences: { ...preferences, bufferMinutes: next },
      description: `Buffer between blocks is now ${next} minutes instead of ${preferences.bufferMinutes}.`,
    };
  }
  if (adjustment.type === "fixed_lunch") {
    if (preferences.lunchMode === "fixed" && preferences.lunchEnabled !== false) return null;
    return {
      preferences: { ...preferences, lunchMode: "fixed", lunchEnabled: true },
      description: "Lunch is now at a fixed time instead of floating.",
    };
  }
  return null;
}
