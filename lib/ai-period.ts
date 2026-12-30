// Server-side period resolution for the interpret-command route.
//
// The model selects a period ENUM only — it never emits the range
// itself. (Luna eval, 30 Dec 2026: the model returned period
// "this_week" with empty rangeStart/rangeEnd; the fields were in its
// output schema even though this resolver always owned them. The
// schema no longer carries them, so this function is the single
// source of every range the route returns.)
//
// `today` is the user's local date (YYYY-MM-DD, already resolved in
// their timezone by the caller), so week/month bounds are computed on
// that local date with plain UTC date math — no timezone conversion
// happens here, matching how the route has always resolved periods.

function dateString(date: Date) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

export function resolvePeriod(period: string, today: string, intent: string): { start: string; end: string } | null {
  const current = new Date(`${today}T00:00:00Z`);
  if (period === "unspecified") period = ["summarize", "risks", "availability"].includes(intent) ? "today" : "this_week";
  if (period === "today") return { start: today, end: today };
  if (period === "tomorrow") {
    const tomorrow = new Date(current);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    return { start: dateString(tomorrow), end: dateString(tomorrow) };
  }
  if (period === "this_week" || period === "next_week") {
    const monday = new Date(current);
    const offset = (current.getUTCDay() + 6) % 7;
    monday.setUTCDate(current.getUTCDate() - offset + (period === "next_week" ? 7 : 0));
    const sunday = new Date(monday);
    sunday.setUTCDate(sunday.getUTCDate() + 6);
    return { start: dateString(monday), end: dateString(sunday) };
  }
  if (period === "this_month" || period === "next_month") {
    const first = new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + (period === "next_month" ? 1 : 0), 1));
    const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0));
    return { start: dateString(first), end: dateString(last) };
  }
  return null;
}
