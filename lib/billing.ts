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
    priceLabel: "First semester free, then €24/semester (€4/month)",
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

export function isUniversityEmail(email: string) {
  const domain = email.trim().toLowerCase().split("@")[1] || "";
  return (
    /(^|\.)(edu|ac\.[a-z]{2}|edu\.[a-z]{2}|ac\.[a-z]{2}\.[a-z]{2})$/.test(domain) ||
    domain.endsWith(".university") ||
    /(taltech|ut|tlu|ttu|tktk|euas|emu|ebs|artun|euroakadeemia)\.ee$/.test(domain) ||
    /(^|\.)(uni|fh|hs|tu|th)-[a-z0-9-]+\.(de|at|ch)$/.test(domain) ||
    /university|hochschule|universitaet|universiteit|universite|universidad|universita|yliopisto|universitet/.test(domain)
  );
}

export type PlanSignals = {
  /** billing_customers.plan */
  billingPlan?: string | null;
  /** billing_customers.status (Stripe subscription status mirror) */
  billingStatus?: string | null;
  /** billing_customers.current_period_end (ISO) */
  currentPeriodEnd?: string | null;
  /** student_verifications.status === 'verified' */
  studentVerified?: boolean;
  /** student_verifications.expires_at (ISO) */
  studentExpiresAt?: string | null;
  /** student_verifications.free_semester_ends_at (ISO); null = legacy row */
  studentFreeUntil?: string | null;
};

const ACTIVE_BILLING_STATUSES = new Set(["active", "trialing"]);

function notExpired(iso: string | null | undefined, now: Date) {
  if (!iso) return true;
  const time = Date.parse(iso);
  return Number.isNaN(time) || time > now.getTime();
}

/**
 * Resolve the effective plan for AI caps from server-side records only.
 * Client-selected plan (onboarding) is never trusted. Anything unknown,
 * inactive or expired falls back to Free — the lowest cap — so a lookup
 * failure can never widen AI spend.
 */
export function resolvePlanId(signals: PlanSignals, now = new Date()): PlanId {
  const billingActive =
    ACTIVE_BILLING_STATUSES.has(signals.billingStatus ?? "") &&
    notExpired(signals.currentPeriodEnd, now);
  if (billingActive && signals.billingPlan === "plus") return "plus";
  if (billingActive && signals.billingPlan === "student") return "student";
  if (
    signals.studentVerified &&
    notExpired(signals.studentExpiresAt, now) &&
    // Free semester is 6 months; verification itself lasts 12 so the paid
    // semester can be bought after the free one ends. Legacy rows without
    // a free-semester stamp keep the old expiry-only behaviour.
    (!signals.studentFreeUntil || notExpired(signals.studentFreeUntil, now))
  ) return "student";
  return "free";
}
