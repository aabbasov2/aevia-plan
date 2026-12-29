import { createHmac, timingSafeEqual } from "node:crypto";

// Stripe billing. Explicit mode gate: BILLING_TEST_MODE=true accepts only
// sk_test_/rk_test_ keys; BILLING_TEST_MODE=false (live, Aziz go-ahead
// 2026-12-29, FIE route) accepts only sk_live_/rk_live_ keys. A mismatched
// key/mode pair never activates billing.
export type BillingPlanChoice = "plus_yearly" | "plus_monthly" | "student";

/** Parse a checkout choice; legacy "plus" means Plus yearly. */
export function parseBillingPlanChoice(value: unknown): BillingPlanChoice | null {
  if (value === "plus" || value === "plus_yearly") return "plus_yearly";
  if (value === "plus_monthly") return "plus_monthly";
  if (value === "student") return "student";
  return null;
}

export type StripeBillingConfig = {
  mode: "test" | "live";
  secretKey: string;
  webhookSecret: string;
  pricePlusYearly: string;
  /** Null until STRIPE_PRICE_PLUS_MONTHLY is wired; monthly fails closed. */
  pricePlusMonthly: string | null;
  priceStudentSemester: string;
  appUrl: string;
};

export function stripeConfig(
  env: Record<string, string | undefined> = process.env,
): StripeBillingConfig | null {
  const mode = env.BILLING_TEST_MODE === "true" ? "test"
    : env.BILLING_TEST_MODE === "false" ? "live" : null;
  if (!mode) return null;
  const secretKey = env.STRIPE_SECRET_KEY ?? "";
  if (!new RegExp(`^(sk|rk)_${mode}_`).test(secretKey)) return null;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET ?? "";
  const pricePlusYearly = env.STRIPE_PRICE_PLUS_YEARLY ?? "";
  const pricePlusMonthlyRaw = env.STRIPE_PRICE_PLUS_MONTHLY ?? "";
  const priceStudentSemester = env.STRIPE_PRICE_STUDENT_SEMESTER ?? "";
  if (!webhookSecret.startsWith("whsec_")) return null;
  if (!pricePlusYearly.startsWith("price_") || !priceStudentSemester.startsWith("price_")) return null;
  // Monthly is additive: a missing/invalid monthly price disables only the
  // monthly option, never the already-wired yearly/student checkout.
  const pricePlusMonthly = pricePlusMonthlyRaw.startsWith("price_") ? pricePlusMonthlyRaw : null;
  const appUrl = (env.NEXT_PUBLIC_APP_URL ?? "https://aeviaplan.com").replace(/\/$/, "");
  return { mode, secretKey, webhookSecret, pricePlusYearly, pricePlusMonthly, priceStudentSemester, appUrl };
}

/**
 * Checkout form params. Plus is a subscription (auto-renews, portal
 * cancel): €84/year or €9/month, same entitlement either interval.
 * Student €24/semester is a ONE-TIME payment — no subscription
 * object exists, so auto-charge after the free semester is structurally
 * impossible; each semester is a fresh, explicit Checkout.
 * Prices must be created tax-inclusive (tax_behavior=inclusive, EUR) with a
 * SaaS tax code in the Stripe test dashboard; automatic_tax then carves VAT
 * out of the €84/€9/€24 the customer sees.
 */
export function checkoutParams(
  config: StripeBillingConfig,
  choice: BillingPlanChoice,
  userId: string,
  customerId: string | null,
  email: string,
): Record<string, string> {
  const isPlus = choice !== "student";
  const price =
    choice === "plus_yearly"
      ? config.pricePlusYearly
      : choice === "plus_monthly"
        ? config.pricePlusMonthly
        : config.priceStudentSemester;
  if (!price) throw new Error("Plus monthly price is not configured.");
  const interval = choice === "plus_monthly" ? "month" : choice === "plus_yearly" ? "year" : "semester";
  const base: Record<string, string> = {
    mode: isPlus ? "subscription" : "payment",
    "line_items[0][price]": price,
    "line_items[0][quantity]": "1",
    success_url: `${config.appUrl}/membership?billing=success`,
    cancel_url: `${config.appUrl}/membership?billing=cancelled`,
    client_reference_id: userId,
    "metadata[user_id]": userId,
    // Entitlement plan stays "plus" for both intervals; choice/interval
    // carry the billing cadence for webhook period + refund maths.
    "metadata[plan]": isPlus ? "plus" : "student",
    "metadata[billing_choice]": choice,
    "metadata[billing_interval]": interval,
    "automatic_tax[enabled]": "true",
    billing_address_collection: "required",
    "tax_id_collection[enabled]": "true",
    // Promotion codes on Plus (either interval) only; Student never stacks
    // a promo on top of the free-semester / €24 semester pricing.
    allow_promotion_codes: isPlus ? "true" : "false",
    // EU consumer withdrawal: express request to start immediately +
    // acknowledgement of proportionate payment, shown at Checkout submit.
    "custom_text[submit][message]":
      "By paying you ask Aevia to start immediately. You may withdraw within 14 days on the Membership page; we refund the unused part (proportionate payment for days used).",
    "metadata[withdrawal_acknowledged]": "true",
  };
  if (customerId) {
    base.customer = customerId;
    base["customer_update[address]"] = "auto";
    base["customer_update[name]"] = "auto";
  } else {
    base.customer_email = email;
    if (choice === "student") base.customer_creation = "always";
  }
  if (isPlus) {
    base["subscription_data[metadata][user_id]"] = userId;
    base["subscription_data[metadata][plan]"] = "plus";
    base["subscription_data[metadata][billing_choice]"] = choice;
    base["subscription_data[metadata][billing_interval]"] = interval;
  } else {
    base["payment_intent_data[metadata][user_id]"] = userId;
    base["payment_intent_data[metadata][plan]"] = "student";
    base["payment_intent_data[description]"] = "Aevia Student — one semester (no auto-renewal)";
  }
  return base;
}

/** Student paid semester length: 6 calendar months from payment. */
export function studentPeriodEnd(from = new Date()): Date {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + 6);
  return end;
}

/** Verify Stripe webhook signature (t=...,v1=...) over the raw body. */
export function verifyStripeSignature(
  rawBody: string,
  header: string | null,
  secret: string,
  nowSeconds = Math.floor(Date.now() / 1000),
  toleranceSeconds = 300,
): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    header.split(",").map((p) => {
      const i = p.indexOf("=");
      return [p.slice(0, i), p.slice(i + 1)];
    }),
  );
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > toleranceSeconds) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const given = parts.v1 ?? "";
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function stripeApi<T>(
  config: StripeBillingConfig,
  path: string,
  params?: Record<string, string>,
  idempotencyKey?: string,
  method?: "GET" | "POST" | "DELETE",
): Promise<T> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: method ?? (params ? "POST" : "GET"),
    headers: {
      Authorization: `Bearer ${config.secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? `Stripe ${response.status}`);
  return data;
}

/** Cancel a subscription immediately. Already-canceled/missing = success. */
export async function cancelStripeSubscription(
  config: StripeBillingConfig,
  subscriptionId: string,
): Promise<void> {
  try {
    await stripeApi(config, `subscriptions/${encodeURIComponent(subscriptionId)}`, undefined, undefined, "DELETE");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such subscription|already canceled/i.test(message)) return;
    throw error;
  }
}

export const WITHDRAWAL_WINDOW_DAYS = 14;

/** EU 14-day withdrawal window from payment time. */
export function withdrawalEligible(paidAtIso: string | null | undefined, now = new Date()): boolean {
  if (!paidAtIso) return false;
  const paid = Date.parse(paidAtIso);
  if (Number.isNaN(paid)) return false;
  return now.getTime() - paid <= WITHDRAWAL_WINDOW_DAYS * 24 * 60 * 60 * 1000 && paid <= now.getTime();
}

/**
 * Paid period length in days for withdrawal refunds. Prefer the actual
 * subscription/semester period (Plus monthly ~30, yearly ~365, Student
 * ~182); fall back to plan defaults when period stamps are missing.
 */
export function billingPeriodDays(
  plan: string | null | undefined,
  periodStartIso: string | null | undefined,
  periodEndIso: string | null | undefined,
): number {
  const start = periodStartIso ? Date.parse(periodStartIso) : NaN;
  const end = periodEndIso ? Date.parse(periodEndIso) : NaN;
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    const days = Math.round((end - start) / (24 * 60 * 60 * 1000));
    if (days >= 1 && days <= 400) return days;
  }
  return plan === "student" ? 182 : 365;
}

/**
 * Proportionate refund in cents: total minus days used / period days.
 * Express immediate start => consumer pays for service already supplied.
 */
export function proportionateRefundCents(
  totalCents: number,
  paidAtIso: string,
  periodDays: number,
  now = new Date(),
): number {
  const usedMs = Math.max(0, now.getTime() - Date.parse(paidAtIso));
  const usedDays = Math.ceil(usedMs / (24 * 60 * 60 * 1000));
  const fraction = Math.min(1, usedDays / periodDays);
  return Math.max(0, Math.round(totalCents * (1 - fraction)));
}

/** Back-compat alias; mode is decided by env + key prefix, not the name. */
export const stripeTestConfig = stripeConfig;
