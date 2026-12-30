import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import {
  billingModeState,
  cancelStripeSubscription,
  existingRefundDecision,
  planWithdrawalRefund,
  resolvePaymentIntentId,
  stripeApi,
  stripeTestConfig,
  withdrawalEligible,
  withdrawalIdempotencyKey,
} from "@/lib/stripe-billing";

// EU 14-day withdrawal: refund the unused proportion, then cancel
// immediately. Order is deliberate (P0 2026-12-30): resolve the payment
// that actually took the money and refund FIRST — if the PI/amount cannot
// be proven, fail safe with an explicit manual-route error and change
// nothing. Never cancel-then-€0.
// H5 retry safety: the planned refund (PI + amount) is persisted on the
// billing row BEFORE refunding, the Stripe idempotency key is
// deterministic per user+PI+amount, an existing-refund check adopts a
// previous attempt's refund instead of stacking a second one (covers
// retries after Stripe's 24h idempotency window), and a recorded
// withdrawal_refund_id short-circuits straight to cancel+record.
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "billing-withdraw", 5);
  if (guard.response) return guard.response;
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled yet." }, { status: 503 });

  const supabase = await createClient();
  type BillingRow = {
    plan?: string | null; status?: string | null;
    stripe_customer_id?: string | null; stripe_subscription_id?: string | null;
    stripe_payment_intent_id?: string | null; last_paid_at?: string | null;
    current_period_start?: string | null; current_period_end?: string | null;
    billing_mode?: string | null; billing_interval?: string | null;
    last_paid_amount_cents?: number | null;
    withdrawal_refund_id?: string | null;
    withdrawal_refund_amount_cents?: number | null;
    withdrawal_payment_intent_id?: string | null;
  };
  let billing: BillingRow | null = null;
  // Withdrawal-state columns arrive with migration 202612300002; until it
  // is applied, fall back tier by tier (idempotency key + existing-refund
  // check still guard retries, the DB state guard joins once applied).
  let withdrawalStateColumns = true;
  const columns =
    "plan,status,stripe_customer_id,stripe_subscription_id,stripe_payment_intent_id,last_paid_at,current_period_start,current_period_end";
  const full = await supabase
    .from("billing_customers")
    .select(`${columns},billing_mode,billing_interval,last_paid_amount_cents,withdrawal_refund_id,withdrawal_refund_amount_cents,withdrawal_payment_intent_id`)
    .eq("user_id", guard.userId!)
    .maybeSingle();
  if (!full.error) {
    billing = full.data as BillingRow | null;
  } else {
    withdrawalStateColumns = false;
    const withMode = await supabase
      .from("billing_customers")
      .select(`${columns},billing_mode`)
      .eq("user_id", guard.userId!)
      .maybeSingle();
    if (withMode.error) {
      const legacy = await supabase
        .from("billing_customers")
        .select(columns)
        .eq("user_id", guard.userId!)
        .maybeSingle();
      billing = legacy.data;
    } else {
      billing = withMode.data;
    }
  }

  if (!billing || billing.plan === "free" || !["active", "past_due"].includes(billing.status ?? "")) {
    return NextResponse.json({ error: "No active paid plan to withdraw from." }, { status: 409 });
  }
  if (billingModeState(billing.billing_mode, config.mode) === "mismatch") {
    return NextResponse.json(
      {
        error: "This billing record belongs to the other Stripe mode and cannot be withdrawn here. Contact hello@aeviaplan.com and we will complete it manually.",
        code: "billing_mode_mismatch",
      },
      { status: 409 },
    );
  }
  // A recorded refund from an earlier in-window attempt on THIS payment
  // may always be finished (cancel+record), even if the retry lands
  // after day 14. A stale record from an older purchase never bypasses
  // the window for a new payment.
  const recordedRefundForThisPayment = Boolean(
    billing.withdrawal_refund_id &&
    billing.withdrawal_payment_intent_id &&
    billing.withdrawal_payment_intent_id === billing.stripe_payment_intent_id,
  );
  if (!recordedRefundForThisPayment && !withdrawalEligible(billing.last_paid_at)) {
    return NextResponse.json(
      { error: "The 14-day withdrawal window has passed. You can cancel renewal in Manage billing." },
      { status: 409 },
    );
  }

  const manualError = (reason: string) => {
    console.error("billing withdraw fail-safe", guard.userId, reason);
    return NextResponse.json(
      {
        error: "Withdrawal could not be completed automatically — nothing was cancelled or charged. Contact hello@aeviaplan.com and we will complete the refund manually.",
        code: "withdrawal_unresolved",
        reason,
      },
      { status: 502 },
    );
  };

  // Admin client up front: the H5 state guard persists the planned
  // refund before any money moves, so storage must be proven first.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return manualError("billing_storage_not_configured");
  const admin = createAdminClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  // Persist withdrawal state; pre-migration columns are stripped with a
  // loud log (guard degraded to idempotency key + refund-list check).
  const persistWithdrawalState = async (fields: Record<string, unknown>) => {
    if (!withdrawalStateColumns) {
      console.error("billing withdraw: withdrawal-state columns missing (migration 202612300002 unapplied), DB guard degraded", guard.userId);
      return true;
    }
    const { error } = await admin
      .from("billing_customers")
      .update(fields)
      .eq("user_id", guard.userId!);
    if (error) console.error("billing withdraw state persist failed", guard.userId, error.message);
    return !error;
  };

  try {
    // Subscription-mode Checkout may store payment_intent=null (pre-Basil
    // webhook versions): resolve via subscription latest_invoice / paid
    // invoices before deciding anything. H6: resolution is scoped to
    // this subscription, the stored paid amount and paid-at — an older
    // unrelated PI is never substituted.
    const paymentIntentId = await resolvePaymentIntentId(
      (path) => stripeApi<Record<string, unknown>>(config, path),
      {
        storedPaymentIntentId: billing.stripe_payment_intent_id,
        subscriptionId: billing.stripe_subscription_id,
        customerId: billing.stripe_customer_id,
        expectedAmountCents: billing.last_paid_amount_cents ?? null,
        lastPaidAtIso: billing.last_paid_at,
      },
    );
    let amountReceived: number | null = null;
    if (paymentIntentId) {
      const intent = await stripeApi<{ amount_received?: number; amount?: number; currency?: string; metadata?: Record<string, string> }>(
        config,
        `payment_intents/${encodeURIComponent(paymentIntentId)}`,
      );
      if (intent.currency && intent.currency !== "eur") return manualError("payment_currency_not_eur");
      if (intent.metadata?.user_id && intent.metadata.user_id !== guard.userId) {
        return manualError("payment_intent_other_user");
      }
      amountReceived = intent.amount_received ?? intent.amount ?? null;
      // H6: the resolved PI must be the payment the row recorded.
      if (
        typeof billing.last_paid_amount_cents === "number" &&
        billing.last_paid_amount_cents > 0 &&
        amountReceived !== billing.last_paid_amount_cents
      ) {
        return manualError("payment_amount_mismatch");
      }
    }

    // H5 resume: a previous attempt already refunded (recorded refund
    // id for this PI) — never refund again, just finish cancel+record.
    const recordedRefundId =
      billing.withdrawal_refund_id &&
      billing.withdrawal_payment_intent_id === paymentIntentId
        ? billing.withdrawal_refund_id
        : null;
    // A persisted planned amount from a previous attempt is reused
    // verbatim (not recomputed smaller), so the idempotency key and
    // the existing-refund adoption below match the first attempt.
    const plannedAmount =
      billing.withdrawal_payment_intent_id === paymentIntentId &&
      typeof billing.withdrawal_refund_amount_cents === "number" &&
      billing.withdrawal_refund_amount_cents > 0
        ? billing.withdrawal_refund_amount_cents
        : null;

    const decision = planWithdrawalRefund({
      paymentIntentId,
      amountReceivedCents: amountReceived,
      lastPaidAtIso: billing.last_paid_at,
      plan: billing.plan,
      periodStartIso: billing.current_period_start,
      periodEndIso: billing.current_period_end,
      billingInterval: billing.billing_interval,
    });
    if (!decision.ok && !recordedRefundId) return manualError(decision.reason);
    const refundCents = recordedRefundId
      ? (billing.withdrawal_refund_amount_cents ?? (decision.ok ? decision.refundCents : 0))
      : (plannedAmount ?? (decision as { refundCents: number }).refundCents);
    if (!paymentIntentId || refundCents <= 0) return manualError("withdrawal_state_inconsistent");
    if (typeof amountReceived === "number" && refundCents > amountReceived) {
      return manualError("planned_refund_exceeds_paid");
    }

    let refundId = recordedRefundId;
    if (!refundId) {
      // 0) Persist the plan BEFORE refunding (DB state guard). If this
      //    fails, stop — refunding without recorded state is how a
      //    retry double-refunds.
      const persisted = await persistWithdrawalState({
        withdrawal_payment_intent_id: paymentIntentId,
        withdrawal_refund_amount_cents: refundCents,
      });
      if (!persisted) return manualError("withdrawal_state_persist_failed");
      // 1) Adopt a previous attempt's refund if Stripe already has one
      //    for this PI (post-idempotency-window retry); any other live
      //    refund on the PI routes to manual, never stacks.
      const existing = await stripeApi<Record<string, unknown>>(
        config,
        `refunds?payment_intent=${encodeURIComponent(paymentIntentId)}&limit=10`,
      ).catch(() => null);
      const existingDecision = existing
        ? existingRefundDecision(existing, refundCents)
        : { action: "proceed" as const };
      if (existingDecision.action === "manual") return manualError(existingDecision.reason);
      if (existingDecision.action === "adopt") {
        refundId = existingDecision.refundId;
      } else {
        // 2) Refund, idempotent per user+PI+amount.
        const refund = await stripeApi<{ id?: string }>(
          config,
          "refunds",
          {
            payment_intent: paymentIntentId,
            amount: String(refundCents),
            reason: "requested_by_customer",
          },
          withdrawalIdempotencyKey(guard.userId!, paymentIntentId, refundCents),
        );
        refundId = refund.id ?? null;
      }
      // Record the refund id immediately; if this write fails the
      // refund-list adoption above still protects a retry, and the
      // final update below retries the record.
      await persistWithdrawalState({
        withdrawal_refund_id: refundId,
        withdrawal_refund_amount_cents: refundCents,
        withdrawal_payment_intent_id: paymentIntentId,
      });
    }
    // 3) Then cancel renewal immediately.
    if (billing.stripe_subscription_id) {
      await cancelStripeSubscription(config, billing.stripe_subscription_id);
    }
    // 4) Then record it — checked, never silent. If this fails the refund
    //    already happened; a retry resumes from the recorded refund id
    //    (or adopts via the refund list) and re-attempts the record.
    const update: Record<string, unknown> = {
      plan: "free",
      status: "canceled",
      stripe_payment_intent_id: paymentIntentId,
      billing_mode: config.mode,
      withdrawal_refund_id: refundId,
      withdrawal_refund_amount_cents: refundCents,
      withdrawal_payment_intent_id: paymentIntentId,
      updated_at: new Date().toISOString(),
    };
    let { error: updateError } = await admin
      .from("billing_customers")
      .update(update)
      .eq("user_id", guard.userId!);
    if (updateError && /billing_mode|withdrawal_/i.test(updateError.message)) {
      // Migration 202612300002 not applied yet: record without its columns.
      const legacyUpdate: Record<string, unknown> = { ...update };
      delete legacyUpdate.billing_mode;
      delete legacyUpdate.withdrawal_refund_id;
      delete legacyUpdate.withdrawal_refund_amount_cents;
      delete legacyUpdate.withdrawal_payment_intent_id;
      ({ error: updateError } = await admin
        .from("billing_customers")
        .update(legacyUpdate)
        .eq("user_id", guard.userId!));
    }
    if (updateError) return manualError(`db_update_failed_after_refund:${updateError.message}`);
    return NextResponse.json({ withdrawn: true, refundCents });
  } catch (error) {
    console.error("billing withdraw failed", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "Withdrawal could not finish. Contact hello@aeviaplan.com and we will complete it manually." },
      { status: 502 },
    );
  }
}
