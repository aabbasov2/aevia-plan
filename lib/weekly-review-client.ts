import { aiFetch } from "./ai-busy.ts";
import { useStore } from "./store.ts";
import { weekWindow, type WeeklyReview, type WeeklyReviewRecord } from "./weekly-review.ts";

/**
 * Client side of the Weekly Review. The stored record in the zustand
 * workspace (persisted + cloud-synced like everything else) is the
 * cache: if a record exists for the week, this is never called, so
 * regenerating a week costs nothing. A first generation costs exactly
 * one AI action, charged server-side by the route's quota reservation.
 */
export async function requestWeeklyReview(weekStart: string): Promise<WeeklyReviewRecord> {
  const state = useStore.getState();
  const { startMs, endMs } = weekWindow(weekStart);
  const inWeek = (ms: number) => ms >= startMs && ms < endMs;

  const dismissedSuggestions = Object.values(state.weeklyReviews ?? {})
    .filter((record) => record.adjustment && record.adjustmentDecision === "dismissed")
    .map((record) => record.adjustment!)
    .slice(-12);

  const response = await aiFetch("/api/ai/weekly-review", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      weekStart,
      tasks: state.tasks,
      events: state.events.filter((event) => inWeek(new Date(event.start).getTime())),
      focusHistory: state.focusHistory.filter((session) => inWeek(session.endedAt ?? session.startedAt)),
      capturedDistractions: state.capturedDistractions.filter((item) => inWeek(item.createdAt)),
      dismissedSuggestions,
    }),
  });
  const data = await response.json().catch(() => ({})) as {
    status?: string;
    review?: WeeklyReview;
    daysWithData?: number;
    error?: string;
  };
  if (!response.ok) throw new Error(data.error ?? "Aevia couldn't write the review just now.");

  if (data.status === "not-enough-data") {
    const record: WeeklyReviewRecord = {
      weekStart,
      status: "not-enough-data",
      daysWithData: data.daysWithData ?? 0,
      generatedAt: Date.now(),
      insights: [],
      droppedInsights: 0,
      adjustment: null,
      figures: {},
      totals: {
        plannedMinutes: 0, focusedMinutes: 0, blocksPlanned: 0, blocksAttended: 0,
        blocksSkipped: 0, sessionsCompleted: 0, sessionsEndedEarly: 0,
        sessionCompletionRatePct: null, tasksCompleted: 0, tasksDue: 0,
        tasksCompletedOnTime: 0, captures: 0,
      },
    };
    state.saveWeeklyReview(record);
    return record;
  }
  if (!data.review) throw new Error("Aevia couldn't write the review just now.");
  const record: WeeklyReviewRecord = {
    ...data.review,
    status: "ready",
    daysWithData: data.daysWithData ?? 0,
  };
  state.saveWeeklyReview(record);
  return record;
}
