import { createHmac, timingSafeEqual } from "node:crypto";

// Stripe TEST-mode scaffolding. Hard gate: only sk_test_/rk_test_ keys are
// accepted, and BILLING_TEST_MODE must be explicitly "true". A live key can
// never activate this code path — going live is a deliberate future change
// gated on OÜ + Wise contract + VAT/OSS (Maya pack 2026-12-29).
export type BillingPlanChoice = "plus" | "student";

export type StripeBillingConfig = {
  secretKey: string;
  webhookSecret: string;
  pricePlusYearly: string;
  priceStudentSemester: string;
  appUrl: string;
};

export function stripeTestConfig(
  env: Record<string, string | undefined> = process.env,
): StripeBillingConfig | null {
  if (env.BILLING_TEST_MODE !== "true") return null;
  const secretKey = env.STRIPE_SECRET_KEY ?? "";
  if (!/^(sk|rk)_test_/.test(secretKey)) return null;
  const webhookSecret = env.STRIPE_WEBHOOK_SECRET ?? "";
  const pricePlusYearly = env.STRIPE_PRICE_PLUS_YEARLY ?? "";
  const priceStudentSemester = env.STRIPE_PRICE_STUDENT_SEMESTER ?? "";
  if (!webhookSecret.startsWith("whsec_")) return null;
  if (!pricePlusYearly.startsWith("price_") || !priceStudentSemester.startsWith("price_")) return null;
  const appUrl = (env.NEXT_PUBLIC_APP_URL ?? "https://aeviaplan.com").replace(/\/$/, "");
  return { secretKey, webhookSecret, pricePlusYearly, priceStudentSemester, appUrl };
}

/**
 * Checkout form params. Plus €84/yr is a subscription (auto-renews, portal
 * cancel). Student €24/semester is a ONE-TIME payment — no subscription
 * object exists, so auto-charge after the free semester is structurally
 * impossible; each semester is a fresh, explicit Checkout.
 * Prices must be created tax-inclusive (tax_behavior=inclusive, EUR) with a
 * SaaS tax code in the Stripe test dashboard; automatic_tax then carves VAT
 * out of the €84/€24 the customer sees.
 */
export function checkoutParams(
  config: StripeBillingConfig,
  choice: BillingPlanChoice,
  userId: string,
  customerId: string | null,
  email: string,
): Record<string, string> {
  const base: Record<string, string> = {
    mode: choice === "plus" ? "subscription" : "payment",
    "line_items[0][price]": choice === "plus" ? config.pricePlusYearly : config.priceStudentSemester,
    "line_items[0][quantity]": "1",
    success_url: `${config.appUrl}/settings/password?billing=success`,
    cancel_url: `${config.appUrl}/settings/password?billing=cancelled`,
    client_reference_id: userId,
    "metadata[user_id]": userId,
    "metadata[plan]": choice,
    "automatic_tax[enabled]": "true",
    billing_address_collection: "required",
    "tax_id_collection[enabled]": "true",
    allow_promotion_codes: "false",
    // EU consumer withdrawal: express request to start immediately +
    // acknowledgement of proportionate payment, shown at Checkout submit.
    "custom_text[submit][message]":
      "By paying you ask Aevia to start immediately. You may withdraw within 14 days in Settings; we refund the unused part (proportionate payment for days used).",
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
  if (choice === "plus") {
    base["subscription_data[metadata][user_id]"] = userId;
    base["subscription_data[metadata][plan]"] = "plus";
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
