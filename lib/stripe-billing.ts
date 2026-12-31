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
  // SEC-PRICE-02: the same price id wired to two plans is a dashboard
  // typo that would silently charge one plan at another's price.
  const configuredIds = [pricePlusYearly, priceStudentSemester, ...(pricePlusMonthly ? [pricePlusMonthly] : [])];
  if (new Set(configuredIds).size !== configuredIds.length) return null;
  const appUrl = validAppUrl(env.NEXT_PUBLIC_APP_URL ?? "https://aeviaplan.com");
  if (!appUrl) return null;
  return { mode, secretKey, webhookSecret, pricePlusYearly, pricePlusMonthly, priceStudentSemester, appUrl };
}

/**
 * SEC-PRICE-02: NEXT_PUBLIC_APP_URL feeds Checkout success/cancel and
 * portal return URLs. Anything other than the production host (or
 * localhost for local dev) — a typo'd domain, a lookalike, an attacker
 * host like evil.example — disables billing entirely (fail closed)
 * instead of redirecting paying customers off-domain. Adding a new
 * legitimate host (e.g. a preview domain) is a deliberate code change
 * here, never an env-only change.
 */
function validAppUrl(raw: string): string | null {
  const trimmed = raw.replace(/\/$/, "");
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.search || url.hash || url.pathname !== "/") return null;
  const isProdHost = url.protocol === "https:" && url.hostname === "aeviaplan.com";
  const isLocal = (url.hostname === "localhost" || url.hostname === "127.0.0.1")
    && (url.protocol === "http:" || url.protocol === "https:");
  return isProdHost || isLocal ? trimmed : null;
}

/**
 * Checkout form params. Plus is a subscription (auto-renews, portal
 * cancel): €84/year or €9/month, same entitlement either interval.
 * Student €24/semester is a ONE-TIME payment — no subscription
 * object exists, so auto-charge after the free month is structurally
 * impossible; each semester is a fresh, explicit Checkout.
 * Prices are the total amount paid (EUR). Aevia is not VAT-registered, so
 * automatic_tax/tax_id_collection stay off until registration/OSS; then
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
    // Not VAT-registered: automatic_tax and tax_id_collection stay OFF
    // until VAT registration/OSS is in place; re-enable both (and update
    // Pricing/Terms/Privacy copy) only with that registration.
    billing_address_collection: "auto",
    // Promotion codes on Plus (either interval) only; Student never stacks
    // a promo on top of the free-month / €24 semester pricing.
    allow_promotion_codes: isPlus ? "true" : "false",
    // EU consumer withdrawal: express request to start immediately +
    // acknowledgement of proportionate payment, shown at Checkout submit.
    "custom_text[submit][message]":
      "By paying you ask Aevia to start immediately. You may withdraw within 14 days on the Membership page: withdraw within the first 24 hours and we refund the full amount paid; after that we refund the unused part (proportionate payment for days used)." +
      // LAUNCH30 is Plus-only; surface its terms at the payment moment.
      (isPlus ? " LAUNCH30 terms: aeviaplan.com/terms#launch30." : ""),
    "metadata[withdrawal_acknowledged]": "true",
    "metadata[billing_mode]": config.mode,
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
    base["subscription_data[metadata][billing_mode]"] = config.mode;
  } else {
    base["payment_intent_data[metadata][user_id]"] = userId;
    base["payment_intent_data[metadata][plan]"] = "student";
    base["payment_intent_data[description]"] = "Aevia Student — one semester (no auto-renewal)";
  }
  return base;
}

/** Student paid semester length: 6 calendar months from payment. */
export function studentPeriodEnd(from = new Date()): Date {
  // Clamp to the target month's last day (31 Aug + 6 months = 28 Feb, not
  // 3 Mar) — mirrors addMonths in lib/student-verification.ts.
  const end = new Date(from);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + 6);
  const lastDay = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
  ).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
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
      // Pinned so response shapes cannot drift with Dashboard defaults.
      // Webhook payload shape follows the endpoint version in Dashboard —
      // keep it on the same version (see LAUNCH30/dashboard checklist).
      "Stripe-Version": "2025-03-31.basil",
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

export type BillingInterval = "month" | "year" | "semester";

const INTERVAL_DEFAULT_DAYS: Record<BillingInterval, number> = {
  month: 30, year: 365, semester: 182,
};
// Sane span for one paid period of each interval. A stamp pair outside
// its interval's range is not this payment's period (missing/inverted
// stamps, stacked Student extension preserving the original start, a
// monthly row carrying a yearly-looking span…) and must not drive the
// refund denominator.
const INTERVAL_SANE_DAYS: Record<BillingInterval, [number, number]> = {
  month: [25, 35], year: [350, 400], semester: [170, 195],
};

/**
 * Infer the billing interval when it was not stored: Student is always a
 * semester; for Plus the amount actually paid separates monthly
 * (€9 / LAUNCH30 €6.30) from yearly (€84 / €58.80) with a wide margin.
 * A deeply discounted yearly payment misread as monthly only shrinks
 * the refund (smaller denominator = more used), never over-refunds.
 */
export function inferBillingInterval(
  plan: string | null | undefined,
  amountCents: number | null | undefined,
): BillingInterval | null {
  if (plan === "student") return "semester";
  if (plan === "plus" && typeof amountCents === "number" && amountCents > 0) {
    return amountCents < 2000 ? "month" : "year";
  }
  return null;
}

/**
 * Paid period length in days for withdrawal refunds (H4). Prefer the
 * actual period stamps, but only when they are sane for the interval;
 * otherwise fall back to the interval default. The old fallback assumed
 * yearly (365) for every Plus row, so a monthly payment with missing
 * stamps refunded 883c of 900c after 7 days instead of ~690c.
 */
export function billingPeriodDays(
  plan: string | null | undefined,
  periodStartIso: string | null | undefined,
  periodEndIso: string | null | undefined,
  options: { interval?: BillingInterval | string | null; amountCents?: number | null } = {},
): number {
  const interval: BillingInterval | null =
    options.interval === "month" || options.interval === "year" || options.interval === "semester"
      ? options.interval
      : inferBillingInterval(plan, options.amountCents);
  const start = periodStartIso ? Date.parse(periodStartIso) : NaN;
  const end = periodEndIso ? Date.parse(periodEndIso) : NaN;
  if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
    const days = Math.round((end - start) / (24 * 60 * 60 * 1000));
    if (interval) {
      const [min, max] = INTERVAL_SANE_DAYS[interval];
      if (days >= min && days <= max) return days;
      // Stamps disagree with the interval (e.g. stacked semester span):
      // trust the interval, not the span.
      return INTERVAL_DEFAULT_DAYS[interval];
    }
    if (days >= 1 && days <= 400) return days;
  }
  if (interval) return INTERVAL_DEFAULT_DAYS[interval];
  return plan === "student" ? 182 : 365;
}

/** Withdrawals inside this window after payment refund in full. */
export const FULL_REFUND_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Withdrawal refund in cents (Aziz ruling 2026-12-30, after the live
 * €6.30-paid / €6.10-refunded test): withdrawal within the first 24
 * hours of the paid period refunds the FULL amount paid — no day is
 * charged for a same-day change of mind. After the first 24 hours the
 * proportionate maths applies unchanged: total minus days used /
 * period days, with each started day counting as a day used (day-ceil
 * kept deliberately — Aziz ruled only on the same-day case). Express
 * immediate start => consumer pays for service already supplied.
 * Applies to every plan that shares this helper (Plus monthly/yearly
 * and the Student one-time semester payment alike).
 */
export function proportionateRefundCents(
  totalCents: number,
  paidAtIso: string,
  periodDays: number,
  now = new Date(),
): number {
  const usedMs = Math.max(0, now.getTime() - Date.parse(paidAtIso));
  if (usedMs < FULL_REFUND_WINDOW_MS) return totalCents;
  const usedDays = Math.ceil(usedMs / (24 * 60 * 60 * 1000));
  const fraction = Math.min(1, usedDays / periodDays);
  return Math.max(0, Math.round(totalCents * (1 - fraction)));
}

/** Back-compat alias; mode is decided by env + key prefix, not the name. */
export const stripeTestConfig = stripeConfig;

// ---------------------------------------------------------------------------
// Money P0 hardening (2026-12-30): withdrawal €0 + test/live row poisoning.
// Pure helpers below are unit-tested in lib/billing.test.mts; routes wire
// them to Stripe/Supabase. Fail-safe rule throughout: when money may have
// been paid but we cannot prove the refund, STOP with an explicit error —
// never cancel-then-€0, never grant on metadata alone.
// ---------------------------------------------------------------------------

export type BillingMode = "test" | "live";

/** Webhook event livemode must match the configured mode exactly. */
export function livemodeMatches(mode: BillingMode, livemode: unknown): boolean {
  return typeof livemode === "boolean" && livemode === (mode === "live");
}

/**
 * Stored billing_mode vs configured mode. "legacy-unknown" = row predates
 * the billing_mode column (null): ids may be test or live, so callers must
 * self-heal on Stripe "No such customer" instead of trusting or bricking.
 */
export function billingModeState(
  stored: string | null | undefined,
  mode: BillingMode,
): "match" | "mismatch" | "legacy-unknown" {
  if (stored === mode) return "match";
  if (stored === "test" || stored === "live") return "mismatch";
  return "legacy-unknown";
}

type LooseObject = Record<string, unknown> | null | undefined;

function idOf(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (value && typeof value === "object") {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "string" && id.length > 0) return id;
  }
  return null;
}

/**
 * Extract a PaymentIntent id from any Stripe object shape we may meet:
 * checkout session / invoice `payment_intent` (string or expanded, pre-Basil),
 * Basil invoice `payments.data[].payment.payment_intent`, subscription
 * `latest_invoice` (expanded invoice), or a bare PI object.
 */
export function extractPaymentIntentId(object: LooseObject): string | null {
  if (!object) return null;
  const direct = idOf(object.payment_intent);
  if (direct) return direct;
  const payments = (object.payments as { data?: Array<LooseObject> } | undefined)?.data;
  if (Array.isArray(payments)) {
    for (const entry of payments) {
      const pi = idOf((entry?.payment as LooseObject)?.payment_intent) ?? idOf(entry?.payment_intent);
      if (pi) return pi;
    }
  }
  const latestInvoice = object.latest_invoice;
  if (latestInvoice && typeof latestInvoice === "object") {
    const pi = extractPaymentIntentId(latestInvoice as LooseObject);
    if (pi) return pi;
  }
  // Bare PaymentIntent object.
  if (typeof object.id === "string" && object.id.startsWith("pi_")) return object.id;
  return null;
}

export type StripeFetcher = (path: string) => Promise<LooseObject>;

export type PaymentIntentRefs = {
  storedPaymentIntentId?: string | null;
  subscriptionId?: string | null;
  customerId?: string | null;
  /** Amount the stored row says was paid (last_paid_amount_cents). */
  expectedAmountCents?: number | null;
  /** When the stored row says it was paid (last_paid_at). */
  lastPaidAtIso?: string | null;
};

/** Subscription id on an invoice, pre-Basil and Basil shapes. */
export function invoiceSubscriptionId(object: LooseObject): string | null {
  const direct = idOf(object?.subscription);
  if (direct) return direct;
  const parent = object?.parent as LooseObject;
  const details = parent?.subscription_details as LooseObject;
  return idOf(details?.subscription);
}

function invoicePaidAtMs(invoice: LooseObject): number | null {
  const transitions = invoice?.status_transitions as LooseObject;
  const seconds = typeof transitions?.paid_at === "number" ? transitions.paid_at
    : typeof invoice?.created === "number" ? invoice.created : null;
  return seconds !== null && seconds > 0 ? seconds * 1000 : null;
}

/**
 * Does this paid invoice plausibly BE the stored payment (H6 scoping)?
 * Skips €0 invoices, invoices for a different subscription, invoices
 * whose amount differs from the stored paid amount, and invoices paid
 * far from the stored paid-at (an older unrelated payment must never be
 * refunded in place of the latest one). Unknown fields do not disqualify
 * — only positive mismatches do.
 */
function invoiceMatchesPayment(invoice: LooseObject, refs: PaymentIntentRefs): boolean {
  if (!invoice || invoice.status !== "paid") return false;
  if (typeof invoice.amount_paid === "number" && invoice.amount_paid <= 0) return false;
  if (
    typeof refs.expectedAmountCents === "number" && refs.expectedAmountCents > 0 &&
    typeof invoice.amount_paid === "number" &&
    invoice.amount_paid !== refs.expectedAmountCents
  ) return false;
  const invoiceSub = invoiceSubscriptionId(invoice);
  if (refs.subscriptionId && invoiceSub && invoiceSub !== refs.subscriptionId) return false;
  if (refs.lastPaidAtIso) {
    const expectedMs = Date.parse(refs.lastPaidAtIso);
    const paidMs = invoicePaidAtMs(invoice);
    // Checkout stamps last_paid_at at webhook time, invoice.paid stamps
    // the invoice's own paid_at: both land within minutes of payment.
    // 48h is generous slack, still far inside a monthly cycle.
    if (Number.isFinite(expectedMs) && paidMs !== null &&
        Math.abs(paidMs - expectedMs) > 48 * 60 * 60 * 1000) return false;
  }
  return true;
}

function selectPaidInvoicePaymentIntent(
  list: LooseObject,
  refs: PaymentIntentRefs,
): string | null {
  const data = (list as { data?: Array<LooseObject> } | null)?.data;
  if (!Array.isArray(data)) return null;
  // Stripe lists newest first. A newest paid invoice of €0 means the
  // latest payment took no money (100% coupon/trial): fail safe to
  // manual instead of walking back to an older invoice's PI (H6).
  const newestPaid = data.find((invoice) => invoice?.status === "paid");
  if (newestPaid && typeof newestPaid.amount_paid === "number" && newestPaid.amount_paid <= 0) {
    return null;
  }
  for (const invoice of data) {
    if (!invoiceMatchesPayment(invoice, refs)) continue;
    const pi = extractPaymentIntentId(invoice);
    if (pi) return pi;
  }
  return null;
}

/**
 * Resolve the PI that actually took the money, robustly:
 * stored id → subscription.latest_invoice → subscription's paid invoices →
 * customer's paid invoices. Subscription-mode Checkout Sessions carry
 * payment_intent=null on pre-Basil webhook versions, so the stored id alone
 * is never trusted as the only source. Every fallback is scoped to the
 * stored payment (subscription / amount / paid-at, H6): an older
 * unrelated PI is never substituted. Returns null when unresolvable —
 * callers must fail safe, not refund €0.
 */
export async function resolvePaymentIntentId(
  fetchStripe: StripeFetcher,
  refs: PaymentIntentRefs,
): Promise<string | null> {
  // A malformed stored id is not trusted; fall through to resolution.
  if (refs.storedPaymentIntentId && /^pi_[A-Za-z0-9]+$/.test(refs.storedPaymentIntentId)) {
    return refs.storedPaymentIntentId;
  }
  if (refs.subscriptionId) {
    // Basil (2025-03-31+): Invoice has NO payment_intent field; the PI
    // lives in invoice.payments, which Stripe only serialises when the
    // payments expansion is requested. Without expand[]=…payments the
    // invoice arrives with neither field and resolution ALWAYS fails —
    // live incident 2026-12-30 (Aziz's first real withdrawal 502'd
    // payment_intent_unresolved on every attempt).
    const subscription = await fetchStripe(
      `subscriptions/${encodeURIComponent(refs.subscriptionId)}?expand[]=latest_invoice&expand[]=latest_invoice.payments`,
    ).catch(() => null);
    const latestInvoice = subscription?.latest_invoice;
    if (latestInvoice && typeof latestInvoice === "object") {
      const invoice = latestInvoice as LooseObject;
      // Newest invoice paid €0: no money to refund on this payment —
      // fail safe, never walk back to an older PI.
      if (invoice?.status === "paid" &&
          typeof invoice.amount_paid === "number" && invoice.amount_paid <= 0) {
        return null;
      }
      if (invoiceMatchesPayment(invoice, refs)) {
        const pi = extractPaymentIntentId(invoice);
        if (pi) return pi;
        // Expanded payments still missing (older API version on the
        // account, partial expansion): fetch the invoice directly with
        // its payments before falling through to the list.
        const invoiceId = typeof invoice?.id === "string" ? invoice.id : null;
        if (invoiceId) {
          const direct = await fetchStripe(
            `invoices/${encodeURIComponent(invoiceId)}?expand[]=payments`,
          ).catch(() => null);
          if (direct && invoiceMatchesPayment(direct, refs)) {
            const directPi = extractPaymentIntentId(direct);
            if (directPi) return directPi;
          }
        }
      }
      // Latest invoice is some other payment (amount/date mismatch):
      // fall through to the scoped invoice list, do not refund it.
    }
    const invoices = await fetchStripe(
      `invoices?subscription=${encodeURIComponent(refs.subscriptionId)}&status=paid&limit=5&expand[]=data.payments`,
    ).catch(() => null);
    const fromInvoices = selectPaidInvoicePaymentIntent(invoices, refs);
    if (fromInvoices) return fromInvoices;
    // A subscription was named but none of its invoices match this
    // payment: do not widen to the customer's other products.
    if (invoices) return null;
  }
  if (refs.customerId) {
    const invoices = await fetchStripe(
      `invoices?customer=${encodeURIComponent(refs.customerId)}&status=paid&limit=5&expand[]=data.payments`,
    ).catch(() => null);
    return selectPaidInvoicePaymentIntent(invoices, refs);
  }
  return null;
}

/**
 * Withdrawal refund decision. `ok:false` means: do not cancel, do not mark
 * withdrawn, surface the explicit reason for manual completion. A €0
 * "refund" on a paid plan is exactly the P0 being killed.
 */
export function planWithdrawalRefund(input: {
  paymentIntentId: string | null;
  amountReceivedCents: number | null | undefined;
  lastPaidAtIso: string | null | undefined;
  plan: string | null | undefined;
  periodStartIso?: string | null;
  periodEndIso?: string | null;
  /** Stored billing_interval ('month'|'year'|'semester'), if stamped. */
  billingInterval?: string | null;
  now?: Date;
}): { ok: true; refundCents: number; totalCents: number } | { ok: false; reason: string } {
  if (!input.paymentIntentId) return { ok: false, reason: "payment_intent_unresolved" };
  const total = input.amountReceivedCents;
  if (typeof total !== "number" || !Number.isFinite(total) || total <= 0) {
    return { ok: false, reason: "amount_received_missing_or_zero" };
  }
  if (!input.lastPaidAtIso || Number.isNaN(Date.parse(input.lastPaidAtIso))) {
    return { ok: false, reason: "last_paid_at_missing" };
  }
  // H4: interval (stored, else inferred from plan+amount) bounds the
  // period denominator, so missing/inverted stamps cannot turn a
  // monthly payment into a yearly-denominator over-refund. The refund
  // is additionally hard-bounded by the amount actually paid.
  const refundCents = Math.min(
    total,
    proportionateRefundCents(
      total,
      input.lastPaidAtIso,
      billingPeriodDays(input.plan, input.periodStartIso, input.periodEndIso, {
        interval: input.billingInterval,
        amountCents: total,
      }),
      input.now ?? new Date(),
    ),
  );
  if (refundCents <= 0) return { ok: false, reason: "computed_refund_zero" };
  return { ok: true, refundCents, totalCents: total };
}

/**
 * H5: deterministic Stripe idempotency key per user+payment+amount.
 * Including the amount means a recomputed (smaller) retry amount can
 * never collide with the first attempt's key as a key-reuse error; the
 * DB withdrawal state + existing-refund check in the withdraw route
 * are what stop that retry from refunding twice.
 */
export function withdrawalIdempotencyKey(
  userId: string,
  paymentIntentId: string,
  refundCents: number,
): string {
  return `withdraw-${userId}-${paymentIntentId}-${refundCents}`;
}

export type ExistingRefundDecision =
  | { action: "proceed" }
  | { action: "adopt"; refundId: string }
  | { action: "manual"; reason: string };

/**
 * H5 guard over Stripe's refund list for a PI, checked before creating
 * a withdrawal refund: an existing succeeded/pending refund of exactly
 * the planned amount is adopted (a previous attempt already refunded —
 * e.g. refund succeeded but cancel/DB failed and the retry comes after
 * Stripe's 24h idempotency window); any other live refund on the PI
 * routes to manual completion instead of stacking a second refund.
 */
export function existingRefundDecision(
  refundList: LooseObject,
  plannedRefundCents: number,
): ExistingRefundDecision {
  const data = (refundList as { data?: Array<LooseObject> } | null)?.data;
  if (!Array.isArray(data)) return { action: "proceed" };
  for (const refund of data) {
    if (!refund || refund.status === "failed" || refund.status === "canceled") continue;
    if (refund.amount === plannedRefundCents && typeof refund.id === "string") {
      return { action: "adopt", refundId: refund.id };
    }
    return { action: "manual", reason: "existing_refund_on_payment_intent" };
  }
  return { action: "proceed" };
}

/**
 * H7 disposition for a checkout.session.completed that failed
 * validation: if money was actually taken (paid, amount > 0) the event
 * must NOT be silently consumed — the webhook returns 500 so Stripe
 * retries and the failure stays loud until config is fixed or a human
 * refunds. Unpaid sessions took no money and are safely ignored (200).
 * Genuinely foreign events (no user_id, livemode mismatch) never reach
 * validation and remain 200-ignore in the route.
 */
export function checkoutFailureDisposition(
  object: LooseObject,
): "retry_500" | "ignore_200" {
  const amount = object?.amount_total;
  return object?.payment_status === "paid" &&
    typeof amount === "number" && amount > 0
    ? "retry_500"
    : "ignore_200";
}

/** List prices in cents (total amount paid; no VAT added — not VAT-registered). LAUNCH30 = 30% off first Plus payment. */
export const LIST_PRICE_CENTS: Record<BillingPlanChoice, number> = {
  plus_yearly: 8400,
  plus_monthly: 900,
  student: 2400,
};

export type CheckoutValidation =
  | { ok: true; plan: "plus" | "student"; choice: BillingPlanChoice }
  | { ok: false; reason: string };

/**
 * Validate a checkout.session.completed before granting entitlement.
 * Missing/unknown plan NEVER defaults to Plus. Requires: paid (or genuinely
 * €0 no_payment_required), EUR, amount in (0, list] (promo-aware: LAUNCH30
 * €58.80/€6.30 passes, over-list/wrong-price fails), session mode matching
 * the plan, and the actual line-item price id matching the configured price
 * for the choice. `lineItemPriceIds=null` means the lookup failed — fail
 * closed so Stripe retries instead of granting unverified.
 */
export function validateCheckoutCompleted(
  config: Pick<StripeBillingConfig, "pricePlusYearly" | "pricePlusMonthly" | "priceStudentSemester">,
  object: LooseObject,
  lineItemPriceIds: string[] | null,
): CheckoutValidation {
  if (!object) return { ok: false, reason: "missing_object" };
  const metadata = (object.metadata ?? {}) as Record<string, string | undefined>;
  const plan = metadata.plan;
  if (plan !== "plus" && plan !== "student") return { ok: false, reason: "missing_or_unknown_plan" };
  const choice = parseBillingPlanChoice(metadata.billing_choice) ??
    (plan === "student" ? "student" : null);
  if (!choice || (plan === "student") !== (choice === "student")) {
    return { ok: false, reason: "plan_choice_mismatch" };
  }
  const expectedMode = plan === "plus" ? "subscription" : "payment";
  if (object.mode !== expectedMode) return { ok: false, reason: "session_mode_mismatch" };
  if (object.currency !== "eur") return { ok: false, reason: "currency_not_eur" };
  const amount = object.amount_total;
  if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 0) {
    return { ok: false, reason: "amount_total_invalid" };
  }
  if (object.payment_status === "no_payment_required") {
    if (amount !== 0) return { ok: false, reason: "no_payment_required_with_amount" };
  } else if (object.payment_status !== "paid" || amount <= 0) {
    return { ok: false, reason: "not_paid" };
  }
  if (amount > LIST_PRICE_CENTS[choice]) return { ok: false, reason: "amount_over_list" };
  if (lineItemPriceIds === null) return { ok: false, reason: "line_items_unavailable" };
  const expectedPrice = choice === "plus_yearly" ? config.pricePlusYearly
    : choice === "plus_monthly" ? config.pricePlusMonthly
    : config.priceStudentSemester;
  if (!expectedPrice || lineItemPriceIds.length !== 1 || lineItemPriceIds[0] !== expectedPrice) {
    return { ok: false, reason: "price_mismatch" };
  }
  return { ok: true, plan, choice };
}

export type BillingRowSnapshot = {
  plan?: string | null;
  status?: string | null;
  current_period_end?: string | null;
  stripe_subscription_id?: string | null;
  billing_mode?: string | null;
  updated_at?: string | null;
};

const LIVE_PLUS_STATUSES = new Set(["active", "trialing", "past_due", "incomplete"]);

function periodInFuture(row: BillingRowSnapshot, now: Date): boolean {
  if (!row.current_period_end) return true; // unknown end: assume live, block dup
  const end = Date.parse(row.current_period_end);
  return Number.isNaN(end) ? true : end > now.getTime();
}

/** Plus entitlement currently live (expired-active does NOT count). */
export function plusIsLive(row: BillingRowSnapshot | null | undefined, now = new Date()): boolean {
  return Boolean(row && row.plan === "plus" && LIVE_PLUS_STATUSES.has(row.status ?? "") && periodInFuture(row, now));
}

/** Paid Student semester currently live. */
export function studentPaidIsLive(row: BillingRowSnapshot | null | undefined, now = new Date()): boolean {
  return Boolean(
    row && row.plan === "student" && row.status === "active" &&
    row.current_period_end && Date.parse(row.current_period_end) > now.getTime(),
  );
}

/**
 * Server-side duplicate/overlap checkout guard. Blocks Plus re-buy while
 * Plus live, Student buy while Plus live (would orphan the subscription),
 * Plus buy while a paid Student semester is live (would burn paid time),
 * and Student re-buy while a paid semester is live. Expired-active rows
 * never block re-purchase. Explicit mode-mismatch rows are quarantined:
 * they neither block nor supply Stripe ids.
 */
export function checkoutBlockReason(
  row: BillingRowSnapshot | null | undefined,
  choice: BillingPlanChoice,
  mode: BillingMode,
  now = new Date(),
): string | null {
  if (!row || billingModeState(row.billing_mode, mode) === "mismatch") return null;
  if (choice === "student") {
    if (plusIsLive(row, now)) {
      return "Plus is active — a Student semester cannot overlap it. Cancel Plus renewal and wait for it to end, or contact hello@aeviaplan.com to switch.";
    }
    if (studentPaidIsLive(row, now)) {
      return "Your paid Student semester is still active — no payment needed yet.";
    }
    return null;
  }
  if (plusIsLive(row, now)) return "Plus is already active. Manage it in the billing portal.";
  if (studentPaidIsLive(row, now)) {
    return "Your paid Student semester is still active — Plus would overwrite it. Wait for it to end or contact hello@aeviaplan.com to switch.";
  }
  return null;
}

/** Student re-payment extends from max(now, current end), never discards paid time. */
export function studentExtensionEnd(
  existingPeriodEndIso: string | null | undefined,
  now = new Date(),
): Date {
  const existing = existingPeriodEndIso ? Date.parse(existingPeriodEndIso) : NaN;
  const base = Number.isFinite(existing) && existing > now.getTime() ? new Date(existing) : now;
  return studentPeriodEnd(base);
}

/**
 * Identity + staleness guard for customer.subscription.* / invoice events.
 * An event for a different subscription than the stored one is stale or
 * orphaned (e.g. delayed subscription.deleted after a Student purchase) and
 * must not overwrite the current entitlement. A non-deleted event older
 * than a canceled/free row's last update must not resurrect Plus after
 * withdrawal. Same-subscription, in-order events apply.
 */
export function subscriptionEventApplies(
  existing: BillingRowSnapshot | null | undefined,
  event: { type: string; subscriptionId?: string | null; createdSeconds?: number | null },
): boolean {
  if (!existing) return true;
  if (
    existing.stripe_subscription_id && event.subscriptionId &&
    existing.stripe_subscription_id !== event.subscriptionId
  ) return false;
  if (existing.plan === "student" && studentPaidIsLive(existing) &&
      existing.stripe_subscription_id !== event.subscriptionId) return false;
  const withdrawnOrCanceled = existing.status === "canceled" || existing.plan === "free";
  if (
    withdrawnOrCanceled && event.type !== "customer.subscription.deleted" &&
    typeof event.createdSeconds === "number" && existing.updated_at &&
    event.createdSeconds * 1000 <= Date.parse(existing.updated_at)
  ) return false;
  return true;
}

/** Fields worth stamping from an invoice.paid object (both API shapes). */
export function invoicePaidFields(object: LooseObject): {
  paymentIntentId: string | null;
  paidAtIso: string | null;
  amountPaidCents: number | null;
  periodStartIso: string | null;
  periodEndIso: string | null;
} {
  const transitions = object?.status_transitions as LooseObject;
  const paidAt = typeof transitions?.paid_at === "number" ? transitions.paid_at
    : typeof object?.created === "number" ? object.created : null;
  const lines = (object?.lines as { data?: Array<LooseObject> } | undefined)?.data;
  const period = lines?.[0]?.period as LooseObject;
  const toIso = (v: unknown) => (typeof v === "number" && v > 0 ? new Date(v * 1000).toISOString() : null);
  return {
    paymentIntentId: extractPaymentIntentId(object),
    paidAtIso: toIso(paidAt),
    amountPaidCents: typeof object?.amount_paid === "number" ? object.amount_paid : null,
    periodStartIso: toIso(period?.start),
    periodEndIso: toIso(period?.end),
  };
}

// ---------------------------------------------------------------------------
// SEC-PRICE-02: price-identity verification. stripeConfig can only check
// env shape offline; it cannot know that STRIPE_PRICE_PLUS_YEARLY really
// points at the €84/year recurring price — a swapped pair of ids in the
// dashboard would silently charge Plus buyers the Student €24 (or vice
// versa). These helpers compare the LIVE Stripe price object against the
// expected identity (list amount, EUR, active, recurring interval /
// one-time). The checkout route runs the verifier for the chosen plan
// before creating a session and fails closed on any mismatch; release
// checks can run it for every plan.
// ---------------------------------------------------------------------------

export type StripePriceLike = {
  id?: unknown;
  active?: unknown;
  currency?: unknown;
  unit_amount?: unknown;
  type?: unknown;
  recurring?: { interval?: unknown } | null;
};

const PRICE_INTERVAL: Record<BillingPlanChoice, "year" | "month" | null> = {
  plus_yearly: "year",
  plus_monthly: "month",
  student: null, // one-time payment, never a subscription price
};

/** Null when the fetched price IS the expected price for the choice. */
export function stripePriceIdentityProblem(
  choice: BillingPlanChoice,
  expectedId: string,
  price: StripePriceLike | null,
): string | null {
  if (!price) return "price_lookup_failed";
  if (price.id !== expectedId) return "price_id_mismatch";
  if (price.active !== true) return "price_inactive";
  if (price.currency !== "eur") return "price_currency_not_eur";
  if (price.unit_amount !== LIST_PRICE_CENTS[choice]) return "price_amount_mismatch";
  const interval = PRICE_INTERVAL[choice];
  if (interval === null) {
    if (price.type !== "one_time" || price.recurring) return "price_not_one_time";
  } else if (price.type !== "recurring" || price.recurring?.interval !== interval) {
    return "price_interval_mismatch";
  }
  return null;
}

/**
 * Verify each chosen plan's configured price id against Stripe. Returns
 * a "choice:problem" string for the first mismatch, null when every
 * price checks out. A lookup failure is a problem (fail closed), never
 * a pass.
 */
export async function verifyStripePrices(
  config: StripeBillingConfig,
  fetchPrice: (priceId: string) => Promise<StripePriceLike | null>,
  choices: BillingPlanChoice[],
): Promise<string | null> {
  for (const choice of choices) {
    const id = choice === "plus_yearly" ? config.pricePlusYearly
      : choice === "plus_monthly" ? config.pricePlusMonthly
      : config.priceStudentSemester;
    if (!id) return `${choice}:price_not_configured`;
    let price: StripePriceLike | null = null;
    try {
      price = await fetchPrice(id);
    } catch {
      price = null;
    }
    const problem = stripePriceIdentityProblem(choice, id, price);
    if (problem) return `${choice}:${problem}`;
  }
  return null;
}
