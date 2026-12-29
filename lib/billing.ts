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
  // TEST-mode gate mirrors lib/stripe-billing.ts (kept dependency-free here
  // because this module is imported client-side too).
  return (
    process.env.BILLING_TEST_MODE === "true" &&
    /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "") &&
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
    /(^|\.)(edu|ac\.[a-z]{2})$/.test(domain) ||
    /(taltech|ut|tlu|ttu|tktk|euas|emu)\.ee$/.test(domain) ||
    /university|hochschule|universitaet/.test(domain)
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
  if (signals.studentVerified && notExpired(signals.studentExpiresAt, now)) return "student";
  return "free";
}
