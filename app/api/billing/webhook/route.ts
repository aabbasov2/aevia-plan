import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import {
  checkoutFailureDisposition,
  extractPaymentIntentId,
  invoicePaidFields,
  invoiceSubscriptionId,
  livemodeMatches,
  plusIsLive,
  resolvePaymentIntentId,
  stripeApi,
  stripeTestConfig,
  studentExtensionEnd,
  studentPaidIsLive,
  subscriptionEventApplies,
  validateCheckoutCompleted,
  verifyStripeSignature as verifySignature,
  type BillingRowSnapshot,
} from "@/lib/stripe-billing";

// Stripe webhook. Signature-verified over the raw body, event-id idempotent
// via stripe_events, service-role writes only. Entitlement truth is
// billing_customers; the Checkout success redirect grants nothing.
// Hardening (2026-12-30 P0s): livemode must match config mode; checkout
// grants only after payment_status/currency/amount/price validation
// (missing plan never defaults to Plus); invoice.paid stamps the real
// payment_intent; stale/other-subscription events cannot overwrite the
// current entitlement; Student re-payment extends, never discards.
// H7 paid-but-unapplied: a signed event where money was taken but the
// entitlement cannot be applied (validation/config mismatch, overlap
// with a live other plan, duplicate subscription) is NEVER silently
// consumed with 200. It throws: the stripe_events row is deleted and
// Stripe gets 500, so it retries (config fixes then apply cleanly) and
// every attempt logs an "ALERT paid_checkout_unapplied" line to alert
// on. Only genuinely foreign/test events (livemode mismatch, no
// user_id) and unpaid sessions are 200-ignored. Residual: after Stripe
// exhausts retries (~3 days) a still-unapplied paid session needs
// manual refund/reconciliation — alert on the log prefix, do not rely
// on retries alone.
export const runtime = "nodejs";

type StripeObject = Record<string, unknown> & {
  id?: string;
  customer?: string;
  subscription?: string;
  status?: string;
  current_period_end?: number;
  current_period_start?: number;
  payment_intent?: string;
  amount_total?: number;
  payment_status?: string;
  client_reference_id?: string;
  metadata?: Record<string, string>;
  items?: { data?: Array<{ current_period_end?: number; current_period_start?: number; price?: { id?: string } }> };
};

type ExistingRow = BillingRowSnapshot & {
  stripe_customer_id?: string | null;
  stripe_payment_intent_id?: string | null;
  last_paid_at?: string | null;
  current_period_start?: string | null;
};

export async function POST(request: Request) {
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled." }, { status: 503 });
  const rawBody = await request.text();
  if (!verifySignature(rawBody, request.headers.get("stripe-signature"), config.webhookSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }
  const event = JSON.parse(rawBody) as {
    id: string; type: string; livemode?: boolean; created?: number;
    data: { object: StripeObject };
  };
  // Test-mode events must never write live entitlements (or vice versa),
  // even if a signing secret is ever shared across endpoints. Order
  // matters for diagnosis: signature verification runs FIRST, so a
  // sandbox endpoint pointed at production fails 400 "Invalid
  // signature" (different endpoint secret) and never reaches this
  // guard; this 200-ignored path only fires when the event was signed
  // with this deployment's own secret but livemode mismatches. Sandbox
  // deliveries to production failing is therefore expected, not a bug:
  // rehearsal needs its own test endpoint -> staging deployment with
  // BILLING_TEST_MODE=true (or local `stripe listen`), never production.
  if (!livemodeMatches(config.mode, event.livemode)) {
    console.error("stripe webhook livemode mismatch ignored", event.type, event.livemode, config.mode);
    return NextResponse.json({ received: true, ignored: "livemode_mismatch" });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Not configured." }, { status: 503 });
  const admin = createAdminClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const { error: seenError } = await admin.from("stripe_events").insert({ id: event.id, type: event.type });
  if (seenError) {
    if (seenError.code === "23505") return NextResponse.json({ received: true, duplicate: true });
    console.error("stripe webhook idempotency insert failed", seenError.message);
    return NextResponse.json({ error: "Storage unavailable." }, { status: 500 });
  }

  const object = event.data.object;
  const userId = object.metadata?.user_id ?? object.client_reference_id;
  const eventStamp = {
    billing_mode: config.mode,
    last_stripe_event_at: typeof event.created === "number"
      ? new Date(event.created * 1000).toISOString()
      : new Date().toISOString(),
  };
  try {
    if (event.type === "checkout.session.completed" && userId) {
      // Validate money actually paid for the configured price before grant.
      let lineItemPriceIds: string[] | null = null;
      if (object.id) {
        try {
          const lines = await stripeApi<{ data?: Array<{ price?: { id?: string } }> }>(
            config,
            `checkout/sessions/${encodeURIComponent(object.id)}/line_items?limit=5`,
          );
          lineItemPriceIds = (lines.data ?? []).map((l) => l.price?.id ?? "");
        } catch (error) {
          console.error("stripe webhook line_items lookup failed", error instanceof Error ? error.message : error);
          lineItemPriceIds = null; // fail closed: 500 below, Stripe retries
        }
      }
      const validation = validateCheckoutCompleted(config, object, lineItemPriceIds);
      if (!validation.ok) {
        if (checkoutFailureDisposition(object) === "retry_500") {
          // Money taken, entitlement not applied (price/amount/currency/
          // config mismatch, e.g. a tax-exclusive price): fail loudly and
          // let Stripe retry instead of eating the payment silently.
          console.error("ALERT paid_checkout_unapplied", validation.reason, object.id, userId);
          throw new Error(`paid_checkout_unapplied:${validation.reason}`);
        }
        console.error("stripe webhook checkout rejected (unpaid, ignored)", validation.reason, object.id);
        return NextResponse.json({ received: true, ignored: validation.reason });
      }
      const existing = await fetchExisting(admin, userId);
      const now = new Date();
      if (validation.plan === "student") {
        if (plusIsLive(existing, now)) {
          // Checkout guard should have blocked this; never orphan a live
          // Plus subscription by nulling its id. Paid-but-unapplied:
          // 500/retry + ALERT (manual refund if it never resolves).
          console.error("ALERT paid_checkout_unapplied student_while_plus_live", userId, object.id);
          if (checkoutFailureDisposition(object) === "retry_500") {
            throw new Error("paid_checkout_unapplied:student_while_plus_live");
          }
          return NextResponse.json({ received: true, ignored: "student_while_plus_live" });
        }
        const extending = studentPaidIsLive(existing, now);
        await upsertBilling(admin, userId, {
          plan: "student", status: "active",
          stripe_customer_id: object.customer ?? existing?.stripe_customer_id ?? null,
          stripe_subscription_id: null,
          stripe_payment_intent_id: extractPaymentIntentId(object),
          last_paid_at: now.toISOString(),
          last_paid_amount_cents: typeof object.amount_total === "number" ? object.amount_total : null,
          billing_interval: "semester",
          withdrawal_refund_id: null, withdrawal_refund_amount_cents: null, withdrawal_payment_intent_id: null,
          current_period_start: extending ? existing!.current_period_start ?? now.toISOString() : now.toISOString(),
          current_period_end: studentExtensionEnd(existing?.current_period_end, now).toISOString(),
          ...eventStamp,
        });
      } else {
        if (studentPaidIsLive(existing, now)) {
          console.error("ALERT paid_checkout_unapplied plus_while_student_live", userId, object.id);
          if (checkoutFailureDisposition(object) === "retry_500") {
            throw new Error("paid_checkout_unapplied:plus_while_student_live");
          }
          return NextResponse.json({ received: true, ignored: "plus_while_student_live" });
        }
        if (plusIsLive(existing, now) && existing?.stripe_subscription_id &&
            object.subscription && existing.stripe_subscription_id !== object.subscription) {
          // The duplicate subscription keeps billing until a human
          // cancels/refunds it in Stripe: ALERT on every retry.
          console.error("ALERT paid_checkout_unapplied duplicate_plus_subscription — manual cancel/refund needed", userId, existing.stripe_subscription_id, object.subscription);
          if (checkoutFailureDisposition(object) === "retry_500") {
            throw new Error("paid_checkout_unapplied:duplicate_plus_subscription");
          }
          return NextResponse.json({ received: true, ignored: "duplicate_plus_subscription" });
        }
        // Resolve the PI now (subscription sessions may carry null): via
        // subscription latest_invoice / paid invoices. invoice.paid also
        // stamps it later; withdraw resolves again as last resort.
        const paymentIntentId = extractPaymentIntentId(object) ??
          await resolvePaymentIntentId(
            (path) => stripeApi<Record<string, unknown>>(config, path),
            { subscriptionId: object.subscription ?? null, customerId: object.customer ?? null },
          );
        const end = new Date(now);
        if (object.metadata?.billing_interval === "month") end.setUTCMonth(end.getUTCMonth() + 1);
        else end.setUTCFullYear(end.getUTCFullYear() + 1);
        await upsertBilling(admin, userId, {
          plan: "plus", status: "active",
          stripe_customer_id: object.customer ?? null,
          stripe_subscription_id: object.subscription ?? null,
          stripe_payment_intent_id: paymentIntentId,
          last_paid_at: now.toISOString(),
          last_paid_amount_cents: typeof object.amount_total === "number" ? object.amount_total : null,
          billing_interval: object.metadata?.billing_interval === "month" ? "month" : "year",
          withdrawal_refund_id: null, withdrawal_refund_amount_cents: null, withdrawal_payment_intent_id: null,
          current_period_start: now.toISOString(),
          current_period_end: end.toISOString(),
          ...eventStamp,
        });
      }
    } else if (
      ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)
      && userId
    ) {
      const existing = await fetchExisting(admin, userId);
      if (!subscriptionEventApplies(existing, {
        type: event.type, subscriptionId: object.id ?? null, createdSeconds: event.created ?? null,
      })) {
        console.error("stripe webhook stale/other subscription event ignored", event.type, object.id, userId);
        return NextResponse.json({ received: true, ignored: "stale_subscription_event" });
      }
      // A subscription event must not grant Plus on metadata alone: if
      // the item price ids are present and none is a configured Plus
      // price (dashboard/portal-created sub, wrong product), fail loud
      // (500/retry + ALERT) instead of granting. Deleted events always
      // apply (they only remove entitlement).
      const itemPriceIds = (object.items?.data ?? [])
        .map((item) => item.price?.id)
        .filter((id): id is string => Boolean(id));
      const plusPriceIds = [config.pricePlusYearly, config.pricePlusMonthly].filter(Boolean);
      if (
        event.type !== "customer.subscription.deleted" &&
        itemPriceIds.length > 0 &&
        !itemPriceIds.some((id) => plusPriceIds.includes(id))
      ) {
        console.error("ALERT subscription_price_mismatch", object.id, userId, itemPriceIds);
        throw new Error("subscription_price_mismatch");
      }
      const periodEnd = object.current_period_end ?? object.items?.data?.[0]?.current_period_end;
      const periodStart = object.current_period_start ?? object.items?.data?.[0]?.current_period_start;
      await upsertBilling(admin, userId, {
        plan: "plus",
        status: event.type === "customer.subscription.deleted" ? "canceled" : (object.status ?? "active"),
        stripe_customer_id: object.customer ?? existing?.stripe_customer_id ?? null,
        stripe_subscription_id: object.id ?? existing?.stripe_subscription_id ?? null,
        // Never null-overwrite a known period (Basil moved stamps to items).
        current_period_start: periodStart
          ? new Date(periodStart * 1000).toISOString()
          : existing?.current_period_start ?? null,
        current_period_end: periodEnd
          ? new Date(periodEnd * 1000).toISOString()
          : existing?.current_period_end ?? null,
        ...eventStamp,
      });
    } else if (event.type === "invoice.paid" && object.customer) {
      // Renewal/first-invoice truth: stamp real PI + paid-at + period on the
      // matching Plus row only. Scoped by subscription when present so a
      // stale invoice cannot touch a Student row.
      const fields = invoicePaidFields(object);
      const subscriptionId = invoiceSubscriptionId(object);
      let query = admin.from("billing_customers")
        .select("user_id,plan,status,stripe_subscription_id,stripe_payment_intent_id,last_paid_at,current_period_start,current_period_end,updated_at")
        .eq("stripe_customer_id", object.customer);
      if (subscriptionId) query = query.eq("stripe_subscription_id", subscriptionId);
      const { data: rows } = await query;
      const row = (rows ?? []).find((r: ExistingRow & { user_id: string }) => r.plan === "plus");
      if (row && fields.amountPaidCents !== null && fields.amountPaidCents > 0) {
        const newer = !row.last_paid_at || !fields.paidAtIso ||
          Date.parse(fields.paidAtIso) >= Date.parse(row.last_paid_at);
        if (newer) {
          await upsertBilling(admin, row.user_id, {
            plan: "plus",
            status: row.status === "canceled" ? "canceled" : "active",
            stripe_payment_intent_id: fields.paymentIntentId ?? row.stripe_payment_intent_id ?? null,
            last_paid_at: fields.paidAtIso ?? row.last_paid_at ?? new Date().toISOString(),
            last_paid_amount_cents: fields.amountPaidCents,
            current_period_start: fields.periodStartIso ?? row.current_period_start ?? null,
            current_period_end: fields.periodEndIso ?? row.current_period_end ?? null,
            ...eventStamp,
          });
        }
      }
    } else if (event.type === "invoice.payment_failed" && object.customer) {
      // Scoped: only the matching Plus subscription goes past_due — never a
      // paid Student row sharing the customer id. Entitlement does NOT
      // die here: resolvePlanId keeps Plus through PAST_DUE_GRACE_DAYS
      // past the last paid period while Stripe retries; invoice.paid
      // restores "active". NOTE (dashboard, verified 2026-12-30): the
      // live endpoint does not yet subscribe to invoice.payment_failed
      // — until it is added there, past_due arrives only via
      // customer.subscription.updated status mirroring. Code handling
      // without the dashboard event is not coverage.
      // Status guard: a late failure event must not resurrect a
      // canceled/withdrawn row into past_due grace.
      let update = admin.from("billing_customers")
        .update({ status: "past_due", updated_at: new Date().toISOString() })
        .eq("stripe_customer_id", object.customer)
        .eq("plan", "plus")
        .in("status", ["active", "trialing", "past_due", "incomplete"]);
      const failedSubscriptionId = invoiceSubscriptionId(object);
      if (failedSubscriptionId) {
        update = update.eq("stripe_subscription_id", failedSubscriptionId);
      }
      const { data: updatedRows, error: updateError } = await update.select("user_id");
      if (updateError) {
        // Never silently consume: throw so the stripe_events row is
        // deleted and Stripe retries with a 500 (same rule as H7).
        throw new Error(`payment_failed_update_failed:${updateError.message}`);
      }
      if (!updatedRows || updatedRows.length === 0) {
        // Foreign customer / already-canceled row / subscription
        // mismatch: nothing to mark. 200 (retrying cannot fix it),
        // but log so a real customer stuck "active" is visible.
        console.error("stripe webhook payment_failed matched no Plus row", object.customer, failedSubscriptionId);
      }
    }
  } catch (error) {
    await admin.from("stripe_events").delete().eq("id", event.id);
    console.error("stripe webhook handling failed", event.type, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Handling failed." }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

// Structural admin client: supabase-js generic inference makes the concrete
// ReturnType unusable as a parameter type; routes only use .from() chains.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = { from: (table: string) => any };

async function fetchExisting(admin: Admin, userId: string): Promise<ExistingRow | null> {
  const columns =
    "plan,status,stripe_customer_id,stripe_subscription_id,stripe_payment_intent_id,last_paid_at,current_period_start,current_period_end,updated_at";
  const withMode = await admin.from("billing_customers")
    .select(`${columns},billing_mode,billing_interval,last_paid_amount_cents`).eq("user_id", userId).maybeSingle();
  if (!withMode.error) return (withMode.data as ExistingRow | null) ?? null;
  const legacy = await admin.from("billing_customers")
    .select(columns).eq("user_id", userId).maybeSingle();
  return (legacy.data as ExistingRow | null) ?? null;
}

async function upsertBilling(admin: Admin, userId: string, row: Record<string, unknown>) {
  const payload: Record<string, unknown> = { user_id: userId, ...row, updated_at: new Date().toISOString() };
  const { error } = await admin.from("billing_customers").upsert(payload, { onConflict: "user_id" });
  if (!error) return;
  if (/billing_mode|last_stripe_event_at|billing_interval|last_paid_amount_cents|withdrawal_/i.test(error.message)) {
    // Migration 202612300002 not applied yet: write without mode columns
    // rather than 500-looping every webhook until it lands.
    const legacy = { ...payload };
    delete legacy.billing_mode;
    delete legacy.last_stripe_event_at;
    delete legacy.billing_interval;
    delete legacy.last_paid_amount_cents;
    delete legacy.withdrawal_refund_id;
    delete legacy.withdrawal_refund_amount_cents;
    delete legacy.withdrawal_payment_intent_id;
    const retry = await admin.from("billing_customers").upsert(legacy, { onConflict: "user_id" });
    if (!retry.error) return;
    throw new Error(retry.error.message);
  }
  throw new Error(error.message);
}
