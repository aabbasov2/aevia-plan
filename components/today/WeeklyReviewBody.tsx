"use client";

import { useStore } from "@/lib/store";
import type { WeeklyReviewRecord } from "@/lib/weekly-review";

function fmtMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function WeeklyReviewTotals({ record }: { record: WeeklyReviewRecord }) {
  const totals = record.totals;
  const rows: Array<[string, string]> = [
    ["Planned", fmtMinutes(totals.plannedMinutes)],
    ["Focused", fmtMinutes(totals.focusedMinutes)],
    ["Blocks skipped", `${totals.blocksSkipped} of ${totals.blocksPlanned}`],
    ["Focus sessions finished", `${totals.sessionsCompleted} of ${totals.sessionsCompleted + totals.sessionsEndedEarly}`],
    ["Tasks completed", `${totals.tasksCompleted} of ${totals.tasksDue} due`],
    ["Thoughts captured", `${totals.captures}`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt className="text-[12px] text-fg-muted">{label}</dt>
          <dd className="text-[15px] font-medium tabular-nums text-fg">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function WeeklyReviewAdjustmentBlock({ record }: { record: WeeklyReviewRecord }) {
  const decide = useStore((state) => state.decideWeeklyReviewAdjustment);
  const adjustment = record.adjustment;
  if (!adjustment) return null;
  return (
    <div className="border-t border-[var(--border)] pt-4">
      <p className="text-[13px] font-medium text-fg">One change for next week</p>
      <p className="mt-1 text-[14px] leading-relaxed text-fg">{adjustment.text}</p>
      {record.adjustmentDecision === "approved" ? (
        <p className="mt-2 text-[13px] text-fg-muted" role="status">
          Approved{record.appliedChange ? ` — ${record.appliedChange}` : "."}
        </p>
      ) : record.adjustmentDecision === "dismissed" ? (
        <p className="mt-2 text-[13px] text-fg-muted" role="status">Dismissed. It will not be suggested again in this form.</p>
      ) : (
        <div className="mt-3 flex gap-2">
          <button type="button" className="btn btn-gold rounded-full px-4" onClick={() => decide(record.weekStart, "approved")}>
            Approve
          </button>
          <button type="button" className="btn rounded-full px-4" onClick={() => decide(record.weekStart, "dismissed")}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

export function WeeklyReviewInsights({ record }: { record: WeeklyReviewRecord }) {
  return (
    <div className="flex flex-col gap-3">
      {record.insights.map((insight, index) => (
        <div key={index} className="border-t border-[var(--border)] pt-3 first:border-t-0 first:pt-0">
          <p className="text-[14px] leading-relaxed text-fg">{insight.text}</p>
          <p className="mt-0.5 text-[12px] tabular-nums text-fg-muted">
            From your week: {insight.citedFigures.join(", ")}
          </p>
        </div>
      ))}
      {record.droppedInsights > 0 && (
        <p className="text-[12px] text-fg-muted">
          {record.droppedInsights} insight{record.droppedInsights === 1 ? " was" : "s were"} dropped for citing numbers this week does not contain.
        </p>
      )}
    </div>
  );
}
