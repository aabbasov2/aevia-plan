"use client";

import { useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { useStore } from "@/lib/store";
import { reviewWeekStartFor } from "@/lib/weekly-review";
import { requestWeeklyReview } from "@/lib/weekly-review-client";
import { WeeklyReviewAdjustmentBlock, WeeklyReviewInsights } from "./WeeklyReviewBody";

/**
 * Sunday 18:00 → Monday surface for the Weekly Review. Outside that
 * window it renders nothing. A stored record is shown as-is — opening
 * Today never regenerates a week and never costs another AI action.
 */
export function WeeklyReviewCard() {
  const [weekStart] = useState(() => reviewWeekStartFor(new Date()));
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const record = useStore((state) => weekStart ? state.weeklyReviews[weekStart] : undefined);
  const dismissCard = useStore((state) => state.dismissWeeklyReviewCard);

  if (!weekStart || hidden || record?.cardDismissed) return null;

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      await requestWeeklyReview(weekStart);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Aevia couldn't write the review just now.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Weekly review" className="rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-[16px] font-semibold text-fg">Weekly review</h2>
        <button
          type="button"
          aria-label="Dismiss weekly review"
          className="btn h-8 w-8 shrink-0 rounded-full p-0"
          onClick={() => { if (record) dismissCard(weekStart); else setHidden(true); }}
        >
          <X size={14} />
        </button>
      </div>

      {!record && (
        <div className="mt-2">
          <p className="text-[14px] leading-relaxed text-fg-muted">
            The week is ready to review. Aevia writes it from your planned blocks, focus sessions and completed tasks — every number in it comes from your week.
          </p>
          {error && <p role="alert" className="mt-2 text-[13px] text-[#d39a76]">{error}</p>}
          <button type="button" className="btn btn-gold mt-3 rounded-full px-4" onClick={generate} disabled={busy}>
            {busy ? "Writing the review…" : "Generate review"}
          </button>
          <p className="mt-2 text-[12px] text-fg-muted">Uses 1 AI action. Generating the same week again is free — the review is stored.</p>
        </div>
      )}

      {record?.status === "not-enough-data" && (
        <p className="mt-2 text-[14px] leading-relaxed text-fg-muted" role="status">
          Not enough week yet. Aevia found activity on {record.daysWithData} of 7 days; a review needs at least 2, otherwise it would be guesswork.
        </p>
      )}

      {record?.status === "ready" && (
        <div className="mt-3 flex flex-col gap-4">
          <WeeklyReviewInsights record={record} />
          <WeeklyReviewAdjustmentBlock record={record} />
          <Link href="/weekly-review" className="text-[13px] font-medium text-gold">
            Open the full review
          </Link>
        </div>
      )}
    </section>
  );
}
