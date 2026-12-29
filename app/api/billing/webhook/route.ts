import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { stripeTestConfig, studentPeriodEnd, verifyStripeSignature } from "@/lib/stripe-billing";

// Stripe webhook (TEST mode). Signature-verified over the raw body, event-id
// idempotent via stripe_events, service-role writes only. Entitlement truth
// is billing_customers; the Checkout success redirect grants nothing.
export const runtime = "nodejs";

type StripeObject = Record<string, unknown> & {
  id?: string;
  customer?: string;
  subscription?: string;
  status?: string;
  current_period_end?: number;
  current_period_start?: number;
  payment_intent?: string;
  client_reference_id?: string;
  metadata?: Record<string, string>;
  items?: { data?: Array<{ current_period_end?: number }> };
};

export async function POST(request: Request) {
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled." }, { status: 503 });
  const rawBody = await request.text();
  if (!verifyStripeSignature(rawBody, request.headers.get("stripe-signature"), config.webhookSecret)) {
    return NextResponse.json({ error: "Invalid signature." }, { status: 400 });
  }
  const event = JSON.parse(rawBody) as { id: string; type: string; data: { object: StripeObject } };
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
  try {
    if (event.type === "checkout.session.completed" && userId) {
      if (object.metadata?.plan === "student") {
        // One-time semester payment: active until +6 months, then Free.
        await upsertBilling(admin, userId, {
          plan: "student", status: "active",
          stripe_customer_id: object.customer ?? null, stripe_subscription_id: null,
          stripe_payment_intent_id: object.payment_intent ?? null,
          last_paid_at: new Date().toISOString(),
          current_period_start: new Date().toISOString(),
          current_period_end: studentPeriodEnd().toISOString(),
        });
      } else {
        // Stamp an approximate period now (monthly vs yearly) so withdrawal
        // refund maths is right even before subscription.updated fills the
        // real period end.
        const start = new Date();
        const end = new Date(start);
        if (object.metadata?.billing_interval === "month") end.setUTCMonth(end.getUTCMonth() + 1);
        else end.setUTCFullYear(end.getUTCFullYear() + 1);
        await upsertBilling(admin, userId, {
          plan: "plus", status: "active",
          stripe_customer_id: object.customer ?? null,
          stripe_subscription_id: object.subscription ?? null,
          stripe_payment_intent_id: object.payment_intent ?? null,
          last_paid_at: start.toISOString(),
          current_period_start: start.toISOString(),
          current_period_end: end.toISOString(),
        });
      }
    } else if (
      ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"].includes(event.type)
      && userId
    ) {
      const periodEnd = object.current_period_end ?? object.items?.data?.[0]?.current_period_end;
      const periodStart = object.current_period_start;
      await upsertBilling(admin, userId, {
        plan: "plus",
        status: event.type === "customer.subscription.deleted" ? "canceled" : (object.status ?? "active"),
        stripe_customer_id: object.customer ?? null,
        stripe_subscription_id: object.id ?? null,
        current_period_start: periodStart ? new Date(periodStart * 1000).toISOString() : null,
        current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
      });
    } else if (event.type === "invoice.payment_failed" && object.customer) {
      await admin.from("billing_customers").update({ status: "past_due", updated_at: new Date().toISOString() })
        .eq("stripe_customer_id", object.customer);
    }
  } catch (error) {
    // Roll back the idempotency row so Stripe's retry can reprocess.
    await admin.from("stripe_events").delete().eq("id", event.id);
    console.error("stripe webhook handling failed", event.type, error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Handling failed." }, { status: 500 });
  }
  return NextResponse.json({ received: true });
}

type AdminClient = {
  from: (table: string) => {
    upsert: (row: Record<string, unknown>, opts: { onConflict: string }) =>
      PromiseLike<{ error: { message: string } | null }>;
  };
};

async function upsertBilling(admin: AdminClient, userId: string, row: Record<string, unknown>) {
  const { error } = await admin.from("billing_customers").upsert(
    { user_id: userId, ...row, updated_at: new Date().toISOString() },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);
}
