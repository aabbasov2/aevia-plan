"use client";

import { useState } from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { useStore } from "@/lib/store";
import { mondayOfWeek, dateStringLocal } from "@/lib/weekly-review";
import { requestWeeklyReview } from "@/lib/weekly-review-client";
import {
  WeeklyReviewAdjustmentBlock,
  WeeklyReviewInsights,
  WeeklyReviewTotals,
} from "@/components/today/WeeklyReviewBody";

export default function WeeklyReviewPage() {
  const weeklyReviews = useStore((state) => state.weeklyReviews);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const records = Object.values(weeklyReviews ?? {})
    .filter((record) => record && typeof record.weekStart === "string")
    .sort((a, b) => b.weekStart.localeCompare(a.weekStart));
  const record = records[0];
  const currentWeekStart = mondayOfWeek(dateStringLocal(new Date()));

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      await requestWeeklyReview(currentWeekStart);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Aevia couldn't write the review just now.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-6 sm:py-10">
      <Link href="/today" className="text-[13px] font-medium text-gold">Back to Today</Link>
      <h1 className="mt-3 text-[24px] font-semibold text-fg">Weekly review</h1>

      {!record && (
        <div className="mt-4 rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-[14px] leading-relaxed text-fg-muted">
            No review has been generated yet. A review covers one finished week and is written only from that week&apos;s numbers.
          </p>
          {error && <p role="alert" className="mt-2 text-[13px] text-[#d39a76]">{error}</p>}
          <button type="button" className="btn btn-gold mt-3 rounded-full px-4" onClick={generate} disabled={busy}>
            {busy ? "Writing the review…" : "Generate this week's review"}
          </button>
          <p className="mt-2 text-[12px] text-fg-muted">Uses 1 AI action. The stored review can be reopened any time at no cost.</p>
        </div>
      )}

      {record?.status === "not-enough-data" && (
        <div className="mt-4 rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-5" role="status">
          <p className="text-[14px] leading-relaxed text-fg-muted">
            Not enough week yet for the week of {format(parseISO(record.weekStart), "d MMM yyyy")}. Aevia found activity on {record.daysWithData} of 7 days; a review needs at least 2, otherwise it would be guesswork.
          </p>
        </div>
      )}

      {record?.status === "ready" && (
        <div className="mt-4 flex flex-col gap-5 rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-[13px] text-fg-muted">
            Week of {format(parseISO(record.weekStart), "d MMM yyyy")} · Written {format(new Date(record.generatedAt), "d MMM, HH:mm")}
          </p>
          <WeeklyReviewTotals record={record} />
          <WeeklyReviewInsights record={record} />
          <WeeklyReviewAdjustmentBlock record={record} />
        </div>
      )}

      {records.length > 1 && (
        <p className="mt-4 text-[13px] text-fg-muted">
          Earlier reviews are kept on this device: {records.slice(1).map((item) => format(parseISO(item.weekStart), "d MMM")).join(", ")}.
        </p>
      )}
    </main>
  );
}
