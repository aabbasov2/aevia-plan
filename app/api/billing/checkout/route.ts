import { NextResponse } from "next/server";
import { checkoutOpen } from "@/lib/launch-gate";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import {
  billingModeState,
  checkoutBlockReason,
  checkoutParams,
  parseBillingPlanChoice,
  stripeApi,
  stripeTestConfig,
  verifyStripePrices,
  type StripePriceLike,
} from "@/lib/stripe-billing";
import {
  parseStudentDate,
  storedStudentEmailStillQualifies,
} from "@/lib/student-verification";

// Explicit test/live mode gate (see lib/stripe-billing.ts).
export async function POST(request: Request) {
  // Private-launch gate (Aziz, 2 Jan 2027): checkout is CLOSED while the
  // app is gated — no new Stripe sessions for anyone, checked before
  // auth so the refusal is identical for every caller. Webhooks and the
  // rest of billing are untouched.
  if (!checkoutOpen()) {
    return NextResponse.json(
      { error: "Checkout is closed while Aevia is in private launch. Join the waitlist and we’ll email you when signups open." },
      { status: 410 },
    );
  }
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

  if (choice === "student") {
    const { data: verification } = await supabase
      .from("student_verifications")
      .select("status,expires_at,free_semester_ends_at,university_email")
      .eq("user_id", guard.userId!)
      .maybeSingle();
    // H2 fail-closed, mirroring isStudentVerifiedActive/membershipState:
    // null/garbage expiry is NOT verified forever, null/garbage
    // free-until is NOT a free month in progress, and a stored domain
    // that fails today's gate (legacy fake domain) cannot buy semesters.
    const expiresAt = parseStudentDate(verification?.expires_at);
    const verified =
      verification?.status === "verified" &&
      storedStudentEmailStillQualifies(verification?.university_email) &&
      expiresAt !== null && expiresAt.getTime() > Date.now();
    if (!verified) {
      return NextResponse.json(
        { error: "Verify your university email first — your first month is free." },
        { status: 403 },
      );
    }
    const freeUntil = parseStudentDate(verification?.free_semester_ends_at);
    if (freeUntil === null) {
      // Incomplete legacy record: neither grant nor sell until the
      // migration backfill / re-verification stamps a real date.
      return NextResponse.json(
        { error: "Your student verification record is incomplete. Re-verify your university email, or contact hello@aeviaplan.com." },
        { status: 409 },
      );
    }
    if (freeUntil.getTime() > Date.now()) {
      return NextResponse.json(
        { error: "Your free student month is still active — no payment needed yet." },
        { status: 409 },
      );
    }
  }

  // billing_mode may not exist until migration 202612300002 is applied:
  // fall back to the pre-migration column set instead of bricking checkout.
  let billing: {
    stripe_customer_id?: string | null; status?: string | null; plan?: string | null;
    current_period_end?: string | null; billing_mode?: string | null;
  } | null = null;
  const withMode = await supabase
    .from("billing_customers")
    .select("stripe_customer_id,status,plan,current_period_end,billing_mode")
    .eq("user_id", guard.userId!)
    .maybeSingle();
  if (withMode.error) {
    const legacy = await supabase
      .from("billing_customers")
      .select("stripe_customer_id,status,plan,current_period_end")
      .eq("user_id", guard.userId!)
      .maybeSingle();
    billing = legacy.data;
  } else {
    billing = withMode.data;
  }

  // Duplicate/overlap guard (Plus↔Student, re-buys). Expired-active rows
  // never block; explicit mode-mismatch rows are quarantined inside.
  const block = checkoutBlockReason(billing, choice, config.mode);
  if (block) return NextResponse.json({ error: block }, { status: 409 });

  // SEC-PRICE-02: verify the configured price id for this plan against
  // the live Stripe price (amount/currency/interval/active) before any
  // session exists. A swapped or re-purposed price id in the dashboard
  // fails checkout closed instead of silently charging the wrong amount.
  const priceProblem = await verifyStripePrices(
    config,
    (priceId) => stripeApi<StripePriceLike>(config, `prices/${encodeURIComponent(priceId)}`),
    [choice],
  );
  if (priceProblem) {
    console.error("billing checkout: price identity verification failed", priceProblem);
    return NextResponse.json(
      { error: "Billing is not configured correctly. Please try again later." },
      { status: 503 },
    );
  }

  // Never reuse a Stripe customer id from the other mode (test cus_ in live
  // = permanent "No such customer" 502). Legacy unknown-mode ids are tried
  // once and self-healed below if Stripe says they do not exist here.
  const reusableCustomerId =
    billingModeState(billing?.billing_mode, config.mode) === "mismatch"
      ? null
      : billing?.stripe_customer_id ?? null;

  const createSession = (customerId: string | null) =>
    stripeApi<{ url: string }>(
      config,
      "checkout/sessions",
      checkoutParams(config, choice, guard.userId!, customerId, user.email!),
      // 10-minute bucket: double-click/two tabs reuse one open session
      // instead of minting parallel subscriptions across a minute boundary.
      `checkout-${guard.userId}-${choice}-${Math.floor(Date.now() / 600000)}${customerId ? "" : "-fresh"}`,
    );

  try {
    let session: { url: string };
    try {
      session = await createSession(reusableCustomerId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!reusableCustomerId || !/no such customer/i.test(message)) throw error;
      console.error("billing checkout: stored customer not in this mode, retrying fresh", guard.userId);
      session = await createSession(null);
    }
    return NextResponse.json({ url: session.url, mode: config.mode });
  } catch (error) {
    console.error("billing checkout failed", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Checkout is unavailable right now." }, { status: 502 });
  }
}
