import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  aggregateWeek,
  applyAdjustmentToPreferences,
  fallbackAdjustment,
  insightCitationsValid,
  isRepeatSuggestion,
  mondayOfWeek,
  reviewWeekStartFor,
  validateAdjustment,
  validateReviewOutput,
  type WeeklyReviewInput,
} from "./weekly-review.ts";
import type { Task, CalendarEvent } from "./types.ts";
import type { CapturedDistraction, FocusSession } from "./focus-time.ts";

// Week: Mon 21 Dec – Sun 27 Dec 2026 (local). "Now" is Sunday 19:00.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const iso = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const NOW = at(27, 19);

const essay: Task = {
  id: "task-essay", title: "Complete essay", durationMinutes: 240,
  deadline: "2026-12-25", recurrence: { kind: "none" }, project: "university",
  completed: true, completedAt: iso(25, 16, 40), focusedMs: 110 * 60_000,
};
const slides: Task = {
  id: "task-slides", title: "Lecture slides", durationMinutes: 90,
  recurrence: { kind: "none" }, project: "university",
};

const block = (id: string, taskId: string, day: number, hour: number, minute: number, durationMinutes: number): CalendarEvent => ({
  id, taskId, title: "block", start: iso(day, hour, minute), durationMinutes, kind: "focus",
});
const session = (id: string, taskId: string, day: number, startH: number, startM: number, focusedMin: number, status: "completed" | "ended"): FocusSession => ({
  id, kind: "focus", taskId, taskTitle: taskId === essay.id ? essay.title : slides.title,
  durationMinutes: focusedMin, startedAt: at(day, startH, startM), status,
  targetEndAt: null, lastResumedAt: null, remainingMs: 0,
  focusedMs: focusedMin * 60_000, endedAt: at(day, startH, startM) + focusedMin * 60_000,
});
const capture = (id: string, taskId: string, day: number): CapturedDistraction => ({
  id, text: "thought", createdAt: at(day, 10), taskId, status: "unprocessed",
});

const fixture: WeeklyReviewInput = {
  weekStart: "2026-12-21",
  nowMs: NOW,
  tasks: [essay, slides],
  events: [
    block("e1", essay.id, 23, 9, 0, 60),   // Wed morning, attended
    block("e2", essay.id, 24, 19, 30, 60), // Thu evening, skipped
    block("e3", essay.id, 25, 14, 0, 60),  // Fri afternoon, attended
    block("e4", slides.id, 24, 20, 0, 45), // Thu evening, skipped
    block("e5", slides.id, 26, 10, 0, 45), // Sat morning, attended (ended early)
  ],
  focusHistory: [
    session("s1", essay.id, 23, 9, 5, 60, "completed"),
    session("s2", essay.id, 25, 14, 0, 50, "completed"),
    session("s3", slides.id, 26, 10, 0, 20, "ended"),
  ],
  capturedDistractions: [capture("c1", essay.id, 23), capture("c2", essay.id, 25), capture("c3", slides.id, 26)],
};

test("mondayOfWeek normalises any day to its Monday", () => {
  assert.equal(mondayOfWeek("2026-12-27"), "2026-12-21"); // Sunday
  assert.equal(mondayOfWeek("2026-12-21"), "2026-12-21"); // Monday itself
  assert.equal(mondayOfWeek("2026-12-24"), "2026-12-21");
});

test("review window: Sunday 18:00 through Monday only", () => {
  assert.equal(reviewWeekStartFor(new Date(2026, 11, 27, 19, 0)), "2026-12-21"); // Sun evening
  assert.equal(reviewWeekStartFor(new Date(2026, 11, 27, 17, 0)), null); // Sun before 18:00
  assert.equal(reviewWeekStartFor(new Date(2026, 11, 28, 9, 0)), "2026-12-21"); // Monday
  assert.equal(reviewWeekStartFor(new Date(2026, 11, 29, 9, 0)), null); // Tuesday
});

test("aggregation: totals match the fixture exactly", () => {
  const agg = aggregateWeek(fixture);
  assert.equal(agg.weekStart, "2026-12-21");
  assert.equal(agg.totals.plannedMinutes, 270);
  assert.equal(agg.totals.focusedMinutes, 130);
  assert.equal(agg.totals.blocksPlanned, 5);
  assert.equal(agg.totals.blocksAttended, 3);
  assert.equal(agg.totals.blocksSkipped, 2);
  assert.equal(agg.totals.sessionsCompleted, 2);
  assert.equal(agg.totals.sessionsEndedEarly, 1);
  assert.equal(agg.totals.sessionCompletionRatePct, 67);
  assert.equal(agg.totals.tasksCompleted, 1);
  assert.equal(agg.totals.tasksDue, 1);
  assert.equal(agg.totals.tasksCompletedOnTime, 1);
  assert.equal(agg.totals.captures, 3);
  assert.equal(agg.daysWithData, 4);
  assert.equal(agg.hasEnoughData, true);
});

test("aggregation: per-task planned vs focused and deadline proximity", () => {
  const agg = aggregateWeek(fixture);
  const essayStats = agg.perTask.find((entry) => entry.taskId === essay.id)!;
  assert.equal(essayStats.plannedMinutes, 180);
  assert.equal(essayStats.focusedMinutes, 110);
  assert.equal(essayStats.blocksSkipped, 1);
  assert.equal(essayStats.captures, 2);
  assert.equal(essayStats.completed, true);
  // Completed Fri 16:40, deadline end-of-day Fri 24:00 -> 440 minutes early.
  assert.equal(essayStats.minutesBeforeDeadline, 440);
  const slidesStats = agg.perTask.find((entry) => entry.taskId === slides.id)!;
  assert.equal(slidesStats.plannedMinutes, 90);
  assert.equal(slidesStats.focusedMinutes, 20);
  assert.equal(slidesStats.minutesBeforeDeadline, null);
});

test("aggregation: day-part skip patterns", () => {
  const agg = aggregateWeek(fixture);
  assert.equal(agg.byDayPart.evening.skipRatePct, 100);
  assert.equal(agg.byDayPart.evening.skippedBlocks, 2);
  assert.equal(agg.byDayPart.morning.skipRatePct, 0);
  assert.equal(agg.byDayPart.afternoon.plannedMinutes, 60);
  assert.equal(agg.figures.eveningSkipRatePct, 100);
});

test("aggregation: a one-day week is not enough data", () => {
  const thin = aggregateWeek({
    ...fixture,
    events: [fixture.events[0]],
    focusHistory: [fixture.focusHistory[0]],
    capturedDistractions: [],
    tasks: [slides],
  });
  assert.equal(thin.daysWithData, 1);
  assert.equal(thin.hasEnoughData, false);
});

test("aggregation: out-of-week and cancelled data is excluded", () => {
  const agg = aggregateWeek({
    ...fixture,
    events: [
      ...fixture.events,
      block("e-next", essay.id, 28, 9, 0, 60),
      { ...block("e-cancelled", essay.id, 22, 9, 0, 60), cancelled: true },
      { ...block("e-meeting", essay.id, 22, 9, 0, 60), taskId: undefined, kind: "meeting" },
    ],
    focusHistory: [...fixture.focusHistory, session("s-next", essay.id, 28, 9, 0, 60, "completed")],
  });
  assert.equal(agg.totals.plannedMinutes, 270);
  assert.equal(agg.totals.focusedMinutes, 130);
});

test("citation validation: figure-backed insights pass in minutes, hours and percent", () => {
  const agg = aggregateWeek(fixture);
  assert.equal(insightCitationsValid("Complete essay took 110 focused minutes against 180 planned minutes.", [110, 180], agg), true);
  assert.equal(insightCitationsValid("You planned 4.5 hours this week and focused 130 minutes.", [270, 130], agg), true);
  assert.equal(insightCitationsValid("Evening blocks were skipped 100% of the time.", [100], agg), true);
  assert.equal(insightCitationsValid("You finished 2 of 9 focus sessions.", [2, 9], agg), false); // 9 is not a figure
});

test("citation validation: fabricated numbers are rejected", () => {
  const agg = aggregateWeek(fixture);
  assert.equal(insightCitationsValid("You focused 999 minutes this week.", [999], agg), false);
  assert.equal(insightCitationsValid("You focused 130 minutes this week.", [], agg), false); // no declared citations
  assert.equal(insightCitationsValid("You focused 130 minutes this week.", [42], agg), false); // declared figure not in aggregate
});

test("validateReviewOutput drops fabricated insights and keeps honest ones", () => {
  const agg = aggregateWeek(fixture);
  const validated = validateReviewOutput({
    insights: [
      { text: "Complete essay took 110 focused minutes against 180 planned minutes.", citedFigures: [110, 180] },
      { text: "You were productive for 999 minutes.", citedFigures: [999] },
      { text: "Evening blocks were skipped 100% of the time.", citedFigures: [100] },
    ],
    adjustment: { type: "earlier_end", minutes: 60, text: "End the planning day 60 minutes earlier." },
  }, agg);
  assert.equal(validated.insights.length, 2);
  assert.equal(validated.dropped.length, 1);
  assert.match(validated.dropped[0].reason, /did not produce/);
  assert.equal(validated.adjustment?.type, "earlier_end");
});

test("validateAdjustment enforces types and bounds", () => {
  assert.equal(validateAdjustment({ type: "earlier_start", minutes: 30, text: "Start earlier." })?.minutes, 30);
  assert.equal(validateAdjustment({ type: "earlier_start", minutes: 500, text: "Too much." }), null);
  assert.equal(validateAdjustment({ type: "more_buffer", minutes: 15, text: "More buffer." })?.type, "more_buffer");
  assert.equal(validateAdjustment({ type: "note", text: "A note." })?.type, "note");
  assert.equal(validateAdjustment({ type: "delete_everything", minutes: 5, text: "No." }), null);
  assert.equal(validateAdjustment({ type: "note", text: "  " }), null);
});

test("repeat detection: same typed change or overlapping wording counts as a repeat", () => {
  const dismissed = [{ type: "earlier_end" as const, minutes: 60, text: "End the planning day 60 minutes earlier so evenings stop absorbing plans." }];
  assert.equal(isRepeatSuggestion({ type: "earlier_end", minutes: 60, text: "Finish planning an hour sooner." }, dismissed), true);
  assert.equal(isRepeatSuggestion({ type: "note", text: "End the planning day earlier so evenings stop absorbing plans that fail." }, dismissed), true);
  assert.equal(isRepeatSuggestion({ type: "more_buffer", minutes: 15, text: "Set the buffer between blocks to 15 minutes." }, dismissed), false);
});

test("fallback adjustment is built only from aggregate figures", () => {
  const agg = aggregateWeek(fixture);
  const fallback = fallbackAdjustment(agg);
  assert.equal(fallback.type, "earlier_end"); // evening skip rate is 100%
  assert.match(fallback.text, /2 of 2/);
});

test("applyAdjustmentToPreferences wires typed adjustments to real settings", () => {
  const prefs = {
    workStartMinutes: 540, workEndMinutes: 1320, bufferMinutes: 10,
    lunchStartMinutes: 780, lunchDurationMinutes: 45,
  };
  const start = applyAdjustmentToPreferences(prefs, { type: "earlier_start", minutes: 30, text: "x" });
  assert.equal(start?.preferences.workStartMinutes, 510);
  assert.match(start?.description ?? "", /08:30/);
  const end = applyAdjustmentToPreferences(prefs, { type: "earlier_end", minutes: 60, text: "x" });
  assert.equal(end?.preferences.workEndMinutes, 1260);
  const buffer = applyAdjustmentToPreferences(prefs, { type: "more_buffer", minutes: 15, text: "x" });
  assert.equal(buffer?.preferences.bufferMinutes, 15);
  const lunch = applyAdjustmentToPreferences(prefs, { type: "fixed_lunch", text: "x" });
  assert.equal(lunch?.preferences.lunchMode, "fixed");
  assert.equal(applyAdjustmentToPreferences(prefs, { type: "note", text: "x" }), null);
  // Already at the bound -> no change, no fake "applied" claim.
  assert.equal(applyAdjustmentToPreferences({ ...prefs, workStartMinutes: 0 }, { type: "earlier_start", minutes: 30, text: "x" }), null);
});

test("caching: the card renders a stored record without calling the route", () => {
  const card = readFileSync(new URL("../components/today/WeeklyReviewCard.tsx", import.meta.url), "utf8");
  assert.match(card, /state\.weeklyReviews\[weekStart\]/);
  // Generation is only reachable from the explicit button handler.
  assert.match(card, /onClick=\{generate\}/);
  assert.doesNotMatch(card, /useEffect\(\(\) => \{[^}]*requestWeeklyReview/);
  const client = readFileSync(new URL("./weekly-review-client.ts", import.meta.url), "utf8");
  assert.match(client, /saveWeeklyReview\(record\)/);
});

test("store: approve applies typed changes, notes go to plannerNotes, dismissals persist", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  assert.match(store, /applyAdjustmentToPreferences\(state\.plannerPreferences, record\.adjustment\)/);
  assert.match(store, /plannerNotes: \[\.\.\.s\.plannerNotes, note\]/);
  assert.match(store, /adjustmentDecision: "dismissed"/);
  assert.match(store, /adjustmentDecision: "approved"/);
  // The planner prompt receives accepted notes.
  const route = readFileSync(new URL("../app/api/ai/interpret-command/route.ts", import.meta.url), "utf8");
  assert.match(route, /plannerNotes/);
  const panel = readFileSync(new URL("../components/aevia/TodayCommandPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /plannerNotes: plannerNotes\.filter/);
});

test("empty-week state: card and page use the honest not-enough-data copy", () => {
  const card = readFileSync(new URL("../components/today/WeeklyReviewCard.tsx", import.meta.url), "utf8");
  assert.match(card, /Not enough week yet/);
  const route = readFileSync(new URL("../app/api/ai/weekly-review/route.ts", import.meta.url), "utf8");
  // The route aggregates and bails BEFORE reserving quota.
  assert.ok(route.indexOf("aggregateWeek({") < route.indexOf("reserveAiCall({"));
  assert.match(route, /hasEnoughData/);
});
