import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { billingModeState, stripeApi, stripeTestConfig } from "@/lib/stripe-billing";

// Customer Portal: invoices, payment method, Plus cancel. Portal features
// are configured in Stripe Dashboard > Billing > Portal (per mode).
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "billing-portal", 10);
  if (guard.response) return guard.response;
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled yet." }, { status: 503 });

  const supabase = await createClient();
  let billing: { stripe_customer_id?: string | null; billing_mode?: string | null } | null = null;
  const withMode = await supabase
    .from("billing_customers")
    .select("stripe_customer_id,billing_mode")
    .eq("user_id", guard.userId!)
    .maybeSingle();
  if (withMode.error) {
    const legacy = await supabase
      .from("billing_customers")
      .select("stripe_customer_id")
      .eq("user_id", guard.userId!)
      .maybeSingle();
    billing = legacy.data;
  } else {
    billing = withMode.data;
  }
  // A customer id from the other mode does not exist here: report no
  // billing account in this mode instead of a dead portal 502 forever.
  if (
    !billing?.stripe_customer_id ||
    billingModeState(billing.billing_mode, config.mode) === "mismatch"
  ) {
    return NextResponse.json({ error: "No billing account yet." }, { status: 404 });
  }
  try {
    const session = await stripeApi<{ url: string }>(config, "billing_portal/sessions", {
      customer: billing.stripe_customer_id,
      return_url: `${config.appUrl}/membership`,
    });
    return NextResponse.json({ url: session.url, mode: config.mode });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/no such customer/i.test(message)) {
      // Legacy unknown-mode row poisoned by the other mode's customer id.
      console.error("billing portal: stored customer not in this mode", guard.userId);
      return NextResponse.json({ error: "No billing account yet." }, { status: 404 });
    }
    console.error("billing portal failed", message);
    return NextResponse.json({ error: "Billing portal is unavailable right now." }, { status: 502 });
  }
}
