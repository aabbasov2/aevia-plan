import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import {
  billingPeriodDays,
  cancelStripeSubscription,
  proportionateRefundCents,
  stripeApi,
  stripeTestConfig,
  withdrawalEligible,
} from "@/lib/stripe-billing";

// EU 14-day withdrawal (TEST mode gate applies): cancel immediately and
// refund the unused proportion. Express immediate start was acknowledged
// at Checkout, so days already supplied are payable.
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "billing-withdraw", 5);
  if (guard.response) return guard.response;
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled yet." }, { status: 503 });

  const supabase = await createClient();
  const { data: billing } = await supabase
    .from("billing_customers")
    .select("plan,status,stripe_subscription_id,stripe_payment_intent_id,last_paid_at,current_period_start,current_period_end")
    .eq("user_id", guard.userId!)
    .maybeSingle();
  if (!billing || billing.status !== "active" || billing.plan === "free") {
    return NextResponse.json({ error: "No active paid plan to withdraw from." }, { status: 409 });
  }
  if (!withdrawalEligible(billing.last_paid_at)) {
    return NextResponse.json(
      { error: "The 14-day withdrawal window has passed. You can cancel renewal in Manage billing." },
      { status: 409 },
    );
  }

  try {
    if (billing.stripe_subscription_id) {
      await cancelStripeSubscription(config, billing.stripe_subscription_id);
    }
    let refundCents = 0;
    if (billing.stripe_payment_intent_id && billing.last_paid_at) {
      const intent = await stripeApi<{ amount_received?: number; amount?: number }>(
        config,
        `payment_intents/${encodeURIComponent(billing.stripe_payment_intent_id)}`,
      );
      const total = intent.amount_received ?? intent.amount ?? 0;
      refundCents = proportionateRefundCents(
        total,
        billing.last_paid_at,
        billingPeriodDays(billing.plan, billing.current_period_start, billing.current_period_end),
      );
      if (refundCents > 0) {
        await stripeApi(
          config,
          "refunds",
          {
            payment_intent: billing.stripe_payment_intent_id,
            amount: String(refundCents),
            reason: "requested_by_customer",
          },
          `withdraw-${guard.userId}-${billing.stripe_payment_intent_id}`,
        );
      }
    }
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (url && serviceKey) {
      const admin = createAdminClient(url, serviceKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      await admin
        .from("billing_customers")
        .update({ plan: "free", status: "canceled", updated_at: new Date().toISOString() })
        .eq("user_id", guard.userId!);
    }
    return NextResponse.json({ withdrawn: true, refundCents });
  } catch (error) {
    console.error("billing withdraw failed", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "Withdrawal could not finish. Contact hello@aeviaplan.com and we will complete it manually." },
      { status: 502 },
    );
  }
}
