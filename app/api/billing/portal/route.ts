import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { stripeApi, stripeTestConfig } from "@/lib/stripe-billing";

// Customer Portal (TEST mode): invoices, payment method, Plus cancel.
// Portal features are configured in Stripe Dashboard > Billing > Portal.
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "billing-portal", 10);
  if (guard.response) return guard.response;
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled yet." }, { status: 503 });

  const supabase = await createClient();
  const { data: billing } = await supabase
    .from("billing_customers")
    .select("stripe_customer_id")
    .eq("user_id", guard.userId!)
    .maybeSingle();
  if (!billing?.stripe_customer_id) {
    return NextResponse.json({ error: "No billing account yet." }, { status: 404 });
  }
  try {
    const session = await stripeApi<{ url: string }>(config, "billing_portal/sessions", {
      customer: billing.stripe_customer_id,
      return_url: `${config.appUrl}/settings/password`,
    });
    return NextResponse.json({ url: session.url, testMode: true });
  } catch (error) {
    console.error("billing portal failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Billing portal is unavailable right now." }, { status: 502 });
  }
}
