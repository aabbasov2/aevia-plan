// Plan catalogue — single source of truth for pricing labels and AI caps.
// Billing checkout stays disabled until Stripe keys + prices + tax/VAT +
// withdrawal flow are configured (see LAUNCH_CHECKLIST).
//
// AI caps are MONTHLY allowances with a daily fair-use sub-cap (spec:
// aevia-ai-caps-limiter-captcha-spec-2026-12-27). The previous field was
// named `aiDailyCap` but held the monthly numbers — wiring it as a daily
// cap would have given Free ~450 calls/month instead of 15. Do not rename
// these back. Plus 300/month is a fair-use cap: marketing copy must not
// promise "unlimited" AI. Decided 2026-12-28: wording is "300 fair-use".
export const PLANS = {
  free: { name: "Free", priceLabel: "€0", aiMonthlyCap: 15, aiDailySubCap: 5 },
  student: {
    name: "Student",
    priceLabel: "First month free, then €24/semester (€4/month)",
    aiMonthlyCap: 150,
    aiDailySubCap: 20,
  },
  plus: {
    name: "Plus",
    priceLabel: "€84/year or €9/month",
    aiMonthlyCap: 300,
    aiDailySubCap: 30,
  },
} as const;

export type PlanId = keyof typeof PLANS;

export function billingConfigured() {
  // Mode gate mirrors lib/stripe-billing.ts (kept dependency-free here
  // because this module is imported client-side too). Test mode requires a
  // test key; live mode (BILLING_TEST_MODE=false) requires a live key.
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  const modeOk = process.env.BILLING_TEST_MODE === "true"
    ? /^(sk|rk)_test_/.test(key)
    : process.env.BILLING_TEST_MODE === "false" && /^(sk|rk)_live_/.test(key);
  return (
    modeOk &&
    Boolean(
      process.env.STRIPE_PRICE_PLUS_YEARLY &&
        process.env.STRIPE_PRICE_PLUS_MONTHLY &&
        process.env.STRIPE_PRICE_STUDENT_SEMESTER,
    )
  );
}

export type PlanSignals = {
  /** billing_customers.plan */
  billingPlan?: string | null;
  /** billing_customers.status (Stripe subscription status mirror) */
  billingStatus?: string | null;
  /** billing_customers.current_period_end (ISO) */
  currentPeriodEnd?: string | null;
  /** billing_customers.current_period_start (ISO); past_due grace anchor */
  currentPeriodStart?: string | null;
  /** billing_customers.last_paid_at (ISO); proves a period was paid for */
  lastPaidAt?: string | null;
  /** student_verifications.status === 'verified' */
  studentVerified?: boolean;
  /** student_verifications.expires_at (ISO) */
  studentExpiresAt?: string | null;
  /** student_verifications.free_semester_ends_at (ISO); null = legacy row */
  studentFreeUntil?: string | null;
  /** billing_customers.billing_mode ('test'|'live'|null legacy) */
  billingMode?: string | null;
  /**
   * Configured Stripe mode. Null/undefined = mode UNKNOWN (e.g.
   * BILLING_TEST_MODE unset/garbage): an explicit-mode billing row is
   * then quarantined (H3 fail-closed) instead of trusted. Callers must
   * pass the env-derived mode explicitly; omitting it no longer means
   * "don't check".
   */
  expectedBillingMode?: "test" | "live" | null;
  /**
   * Stored university_email still passes today's domain gate (H2),
   * computed server-side via storedStudentEmailStillQualifies in
   * lib/student-verification.ts (not imported here: this module is
   * client-safe, that one uses node:crypto). Explicit false blocks the
   * student grant; entitlement callers (api-guard, billing status)
   * must always pass it.
   */
  studentDomainValid?: boolean;
};

const ACTIVE_BILLING_STATUSES = new Set(["active", "trialing"]);

/**
 * Renewal payment failure grace (Lane G, 2026-12-30): a Plus subscription
 * that goes past_due keeps Plus for this many days past the end of the
 * last PAID period while Stripe retries / the customer updates their
 * card — no instant entitlement kill on a failed renewal. After grace,
 * Free (data untouched; paying again restores Plus via invoice.paid).
 */
export const PAST_DUE_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

function parseMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : time;
}

/**
 * When past_due grace ends, or null when grace cannot be proven.
 * Anchor problem: on renewal Stripe rolls current_period_start/end to
 * the NEW (unpaid) period, so period_end alone would either kill
 * entitlement instantly (end already past, pre-roll) or grant a free
 * month/year (end rolled forward). Proof of a paid period is
 * lastPaidAt sitting at the start of a period (checkout and
 * invoice.paid both stamp it that way):
 * - not rolled: period_start ≈ lastPaidAt, paid end = period_end;
 * - rolled: period_start = paid end, lastPaidAt ≈ one period earlier.
 * paidPeriodEnd = max(period_start, lastPaidAt + period length) covers
 * both (month-length variance errs a few days generous, never short).
 * A first-invoice failure has no lastPaidAt proof and a period_end
 * weeks/months out: no grace, no unpaid Plus. Callers that do not pass
 * currentPeriodStart/lastPaidAt get only the narrow fallback in
 * resolvePlanId (period_end just passed), never the rolled period.
 */
export function pastDueGraceEndsAt(signals: PlanSignals, now = new Date()): Date | null {
  if (signals.billingPlan !== "plus" || signals.billingStatus !== "past_due") return null;
  const periodStart = parseMs(signals.currentPeriodStart);
  const periodEnd = parseMs(signals.currentPeriodEnd);
  const lastPaid = parseMs(signals.lastPaidAt);
  if (periodStart === null || periodEnd === null || lastPaid === null) return null;
  const periodLength = periodEnd - periodStart;
  if (periodLength <= 0) return null;
  // lastPaidAt must belong to this subscription's paid period: stamped
  // at its start (not rolled, ≤2d slack for webhook timing) or one
  // period before the rolled start. A stale lastPaidAt from an old
  // subscription proves nothing about this one.
  if (lastPaid > periodStart + 2 * DAY_MS) return null;
  if (periodStart - lastPaid > periodLength + PAST_DUE_GRACE_DAYS * DAY_MS) return null;
  if (lastPaid > now.getTime()) return null;
  const paidPeriodEnd = Math.max(periodStart, lastPaid + periodLength);
  return new Date(paidPeriodEnd + PAST_DUE_GRACE_DAYS * DAY_MS);
}

function notExpired(iso: string | null | undefined, now: Date) {
  // Null/garbage dates fail CLOSED: legacy rows are backfilled by migration
  // 202612300003 (student) / webhook period stamps (billing); an unstamped
  // or corrupt expiry must never grant entitlement forever.
  if (!iso) return false;
  const time = Date.parse(iso);
  return !Number.isNaN(time) && time > now.getTime();
}

/**
 * Resolve the effective plan for AI caps from server-side records only.
 * Client-selected plan (onboarding) is never trusted. Anything unknown,
 * inactive or expired falls back to Free — the lowest cap — so a lookup
 * failure can never widen AI spend.
 */
export function resolvePlanId(signals: PlanSignals, now = new Date()): PlanId {
  // Test-mode rows must not grant entitlement in live mode (and vice
  // versa). H3: when the configured mode is UNKNOWN (expectedBillingMode
  // null/undefined, e.g. BILLING_TEST_MODE unset/garbage) an explicit-mode
  // row is quarantined too — env misconfiguration must not silently
  // re-open test-row poisoning. Legacy null-mode rows still count: they
  // predate the column and only the manual Dashboard audit in migration
  // 202612300002 can prove which mode their ids belong to (launch gate:
  // zero null-mode rows with Stripe ids, counts recorded).
  const modeQuarantined =
    (signals.billingMode === "test" || signals.billingMode === "live") &&
    signals.billingMode !== signals.expectedBillingMode;
  const billingActive =
    !modeQuarantined &&
    ACTIVE_BILLING_STATUSES.has(signals.billingStatus ?? "") &&
    notExpired(signals.currentPeriodEnd, now);
  if (billingActive && signals.billingPlan === "plus") return "plus";
  if (billingActive && signals.billingPlan === "student") return "student";
  // past_due grace: failed renewal ≠ instant Free, but grace requires
  // proof a period was paid (QA P2, tightened wave-3). Proven-paid
  // anchor first (pastDueGraceEndsAt); narrow fallback for callers
  // passing lastPaidAt without currentPeriodStart: lastPaidAt must be
  // the START of the period that ends at period_end, i.e. the span
  // period_end − lastPaidAt must be a plausible Plus period length —
  // one calendar month (28–31d, 27–32 with slack) or one year
  // (365/366d, 364–367 with slack). Any other span means lastPaidAt is
  // not this period's anchor (stale payment from an older
  // subscription, zero-length, multi-period) and proves nothing.
  // Period-end proximity ALONE grants nothing — a
  // first-invoice/renewal-failure shape with a near period_end and no
  // payment proof is Free.
  if (!modeQuarantined && signals.billingPlan === "plus" && signals.billingStatus === "past_due") {
    const graceEnds = pastDueGraceEndsAt(signals, now);
    if (graceEnds && now.getTime() <= graceEnds.getTime()) return "plus";
    const periodEnd = parseMs(signals.currentPeriodEnd);
    const lastPaid = parseMs(signals.lastPaidAt);
    const spanDays = periodEnd !== null && lastPaid !== null
      ? (periodEnd - lastPaid) / DAY_MS
      : null;
    const plausiblePaidPeriod = spanDays !== null &&
      ((spanDays >= 27 && spanDays <= 32) || (spanDays >= 364 && spanDays <= 367));
    if (
      periodEnd !== null &&
      lastPaid !== null &&
      plausiblePaidPeriod &&
      lastPaid <= now.getTime() &&
      periodEnd <= now.getTime() + DAY_MS &&
      now.getTime() <= periodEnd + PAST_DUE_GRACE_DAYS * DAY_MS
    ) return "plus";
  }
  if (
    signals.studentVerified &&
    // H2: a legacy verified row on a now-rejected domain (fakeuniversity
    // .com, fake.edu.de…) grants nothing, however fresh its dates are.
    signals.studentDomainValid !== false &&
    notExpired(signals.studentExpiresAt, now) &&
    // Free month is 1 calendar month; verification itself lasts 12 so a paid
    // semester can be bought after the free month ends. A missing free-period
    // stamp fails closed (migration 202612300003 backfills legacy rows).
    notExpired(signals.studentFreeUntil, now)
  ) return "student";
  return "free";
}
