import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { checkoutParams, parseBillingPlanChoice, stripeApi, stripeTestConfig } from "@/lib/stripe-billing";

// Explicit test/live mode gate (see lib/stripe-billing.ts).
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "billing-checkout", 10);
  if (guard.response) return guard.response;
  const config = stripeTestConfig();
  if (!config) return NextResponse.json({ error: "Billing is not enabled yet." }, { status: 503 });

  const body = (await request.json().catch(() => ({}))) as { plan?: string; withdrawalAcknowledged?: boolean };
  const choice = parseBillingPlanChoice(body.plan);
  if (!choice) {
    return NextResponse.json(
      { error: "Choose Plus yearly, Plus monthly, or Student." },
      { status: 400 },
    );
  }
  if (choice === "plus_monthly" && !config.pricePlusMonthly) {
    return NextResponse.json({ error: "Plus monthly is not enabled yet." }, { status: 503 });
  }
  if (body.withdrawalAcknowledged !== true) {
    return NextResponse.json(
      { error: "Confirm immediate start and the 14-day withdrawal terms first." },
      { status: 400 },
    );
  }

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user?.email) return NextResponse.json({ error: "Sign in to use Aevia." }, { status: 401 });

  // Student paid semester requires verified student status server-side.
  if (choice === "student") {
    const { data: verification } = await supabase
      .from("student_verifications")
      .select("status,expires_at,free_semester_ends_at")
      .eq("user_id", guard.userId!)
      .maybeSingle();
    const verified =
      verification?.status === "verified" &&
      (!verification.expires_at || Date.parse(verification.expires_at) > Date.now());
    const freeSemesterActive = verified &&
      (!verification?.free_semester_ends_at || Date.parse(verification.free_semester_ends_at) > Date.now());
    if (!verified) {
      return NextResponse.json(
        { error: "Verify your university email first — your first semester is free." },
        { status: 403 },
      );
    }
    if (freeSemesterActive) {
      return NextResponse.json(
        { error: "Your free student semester is still active — no payment needed yet." },
        { status: 409 },
      );
    }
  }

  const { data: billing } = await supabase
    .from("billing_customers")
    .select("stripe_customer_id,status,plan")
    .eq("user_id", guard.userId!)
    .maybeSingle();
  if (choice !== "student" && billing?.plan === "plus" && billing.status === "active") {
    return NextResponse.json({ error: "Plus is already active. Manage it in the billing portal." }, { status: 409 });
  }

  try {
    const session = await stripeApi<{ url: string }>(
      config,
      "checkout/sessions",
      checkoutParams(config, choice, guard.userId!, billing?.stripe_customer_id ?? null, user.email),
      `checkout-${guard.userId}-${choice}-${Math.floor(Date.now() / 60000)}`,
    );
    return NextResponse.json({ url: session.url, mode: config.mode });
  } catch (error) {
    console.error("billing checkout failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Checkout is unavailable right now." }, { status: 502 });
  }
}
