import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { PAST_DUE_GRACE_DAYS, PLANS, pastDueGraceEndsAt, resolvePlanId } from "./billing.ts";
import { billingPeriodDays, checkoutParams, parseBillingPlanChoice, proportionateRefundCents, stripePriceIdentityProblem, stripeTestConfig, studentPeriodEnd, verifyStripePrices, verifyStripeSignature, withdrawalEligible, type StripePriceLike } from "./stripe-billing.ts";

test("AI caps are monthly allowances with daily fair-use sub-caps", () => {
  assert.deepEqual(
    [PLANS.free.aiMonthlyCap, PLANS.free.aiDailySubCap],
    [15, 5],
  );
  assert.deepEqual(
    [PLANS.student.aiMonthlyCap, PLANS.student.aiDailySubCap],
    [150, 20],
  );
  assert.deepEqual(
    [PLANS.plus.aiMonthlyCap, PLANS.plus.aiDailySubCap],
    [300, 30],
  );
  // Regression guard: the old misnamed field must not come back.
  for (const plan of Object.values(PLANS)) {
    assert.equal("aiDailyCap" in plan, false);
  }
});

test("resolvePlanId trusts only active server-side records, defaults Free", () => {
  const now = new Date("2026-12-27T12:00:00Z");
  assert.equal(resolvePlanId({}, now), "free");
  // Null period end fails closed (legacy rows backfilled/stamped first).
  assert.equal(
    resolvePlanId({ billingPlan: "plus", billingStatus: "active" }, now),
    "free",
  );
  assert.equal(
    resolvePlanId({ billingPlan: "plus", billingStatus: "active", currentPeriodEnd: "2027-12-27T12:00:00Z" }, now),
    "plus",
  );
  assert.equal(
    resolvePlanId({ billingPlan: "plus", billingStatus: "canceled" }, now),
    "free",
  );
  assert.equal(
    resolvePlanId(
      {
        billingPlan: "plus",
        billingStatus: "active",
        currentPeriodEnd: "2026-12-01T00:00:00Z",
      },
      now,
    ),
    "free",
  );
  // Null student dates fail closed, never verified-forever.
  assert.equal(resolvePlanId({ studentVerified: true }, now), "free");
  assert.equal(
    resolvePlanId({ studentVerified: true, studentExpiresAt: "2027-12-01T00:00:00Z", studentFreeUntil: "2027-01-27T12:00:00Z" }, now),
    "student",
  );
  // Free month over but verification still valid: Free until paid.
  assert.equal(
    resolvePlanId(
      { studentVerified: true, studentExpiresAt: "2027-12-01T00:00:00Z", studentFreeUntil: "2026-12-01T00:00:00Z" },
      now,
    ),
    "free",
  );
  assert.equal(
    resolvePlanId(
      { studentVerified: true, studentExpiresAt: "2026-01-01T00:00:00Z" },
      now,
    ),
    "free",
  );
  // Paid Plus outranks student verification.
  assert.equal(
    resolvePlanId(
      { billingPlan: "plus", billingStatus: "trialing", currentPeriodEnd: "2027-12-27T12:00:00Z", studentVerified: true },
      now,
    ),
    "plus",
  );
});

const testEnv = {
  BILLING_TEST_MODE: "true",
  STRIPE_SECRET_KEY: "sk_test_dummy",
  STRIPE_WEBHOOK_SECRET: "whsec_dummy",
  STRIPE_PRICE_PLUS_YEARLY: "price_plus_yearly",
  STRIPE_PRICE_PLUS_MONTHLY: "price_plus_monthly",
  STRIPE_PRICE_STUDENT_SEMESTER: "price_student",
};

test("stripe config requires explicit mode matching the key prefix", () => {
  assert.ok(stripeTestConfig(testEnv));
  assert.equal(stripeTestConfig(testEnv)?.pricePlusMonthly, "price_plus_monthly");
  // Monthly env is additive: missing/invalid disables only monthly.
  const withoutMonthly: Record<string, string | undefined> = { ...testEnv };
  delete withoutMonthly.STRIPE_PRICE_PLUS_MONTHLY;
  assert.equal(stripeTestConfig(withoutMonthly)?.pricePlusMonthly, null);
  assert.equal(
    stripeTestConfig({ ...testEnv, STRIPE_PRICE_PLUS_MONTHLY: "not-a-price" })?.pricePlusMonthly,
    null,
  );
  assert.equal(stripeTestConfig({ ...testEnv, STRIPE_SECRET_KEY: "sk_live_dummy" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, BILLING_TEST_MODE: undefined }), null);
  // Live: BILLING_TEST_MODE=false + live restricted key activates; a test
  // key in live mode (or live key in test mode, above) never does.
  const live = stripeTestConfig({ ...testEnv, BILLING_TEST_MODE: "false", STRIPE_SECRET_KEY: "rk_live_dummy" });
  assert.equal(live?.mode, "live");
  assert.equal(stripeTestConfig({ ...testEnv, BILLING_TEST_MODE: "false" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, STRIPE_WEBHOOK_SECRET: "" }), null);
});

test("SEC-PRICE-02: stripe config rejects off-domain app URLs and duplicate price ids", () => {
  // Default (unset) and the real production host are accepted.
  assert.equal(stripeTestConfig(testEnv)?.appUrl, "https://aeviaplan.com");
  assert.ok(stripeTestConfig({ ...testEnv, NEXT_PUBLIC_APP_URL: "https://aeviaplan.com" }));
  assert.ok(stripeTestConfig({ ...testEnv, NEXT_PUBLIC_APP_URL: "http://localhost:3000" }));
  // Attacker host, lookalike host, and plain-http production are not.
  assert.equal(stripeTestConfig({ ...testEnv, NEXT_PUBLIC_APP_URL: "https://evil.example" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, NEXT_PUBLIC_APP_URL: "https://aeviaplan.com.evil.example" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, NEXT_PUBLIC_APP_URL: "http://aeviaplan.com" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, NEXT_PUBLIC_APP_URL: "https://aeviaplan.com/app" }), null);
  // The same price id wired to two plans disables billing entirely.
  assert.equal(stripeTestConfig({ ...testEnv, STRIPE_PRICE_STUDENT_SEMESTER: "price_plus_yearly" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, STRIPE_PRICE_PLUS_MONTHLY: "price_plus_yearly" }), null);
});

test("SEC-PRICE-02: price identity verification catches swapped/wrong Stripe prices", async () => {
  const config = stripeTestConfig(testEnv)!;
  const good: Record<string, StripePriceLike> = {
    price_plus_yearly: { id: "price_plus_yearly", active: true, currency: "eur", unit_amount: 8400, type: "recurring", recurring: { interval: "year" } },
    price_plus_monthly: { id: "price_plus_monthly", active: true, currency: "eur", unit_amount: 900, type: "recurring", recurring: { interval: "month" } },
    price_student: { id: "price_student", active: true, currency: "eur", unit_amount: 2400, type: "one_time", recurring: null },
  };
  const fetchGood = async (id: string) => good[id] ?? null;
  assert.equal(await verifyStripePrices(config, fetchGood, ["plus_yearly", "plus_monthly", "student"]), null);
  // Swapped env ids (yearly var pointing at the student price): the
  // fetched price is the €24 one-time price, not the €84/year one.
  const swapped = stripeTestConfig({
    ...testEnv,
    STRIPE_PRICE_PLUS_YEARLY: "price_student",
    STRIPE_PRICE_STUDENT_SEMESTER: "price_plus_yearly",
  })!;
  assert.match(
    (await verifyStripePrices(swapped, fetchGood, ["plus_yearly"])) ?? "",
    /^plus_yearly:price_amount_mismatch$/,
  );
  // Wrong amount, wrong currency, inactive, and lookup failure all fail.
  assert.equal(
    stripePriceIdentityProblem("plus_yearly", "price_plus_yearly", { ...good.price_plus_yearly, unit_amount: 2400 }),
    "price_amount_mismatch",
  );
  assert.equal(
    stripePriceIdentityProblem("student", "price_student", { ...good.price_student, currency: "usd" }),
    "price_currency_not_eur",
  );
  assert.equal(
    stripePriceIdentityProblem("student", "price_student", { ...good.price_student, active: false }),
    "price_inactive",
  );
  assert.equal(
    stripePriceIdentityProblem("plus_monthly", "price_plus_monthly", { ...good.price_plus_monthly, recurring: { interval: "year" } }),
    "price_interval_mismatch",
  );
  assert.match(
    (await verifyStripePrices(config, async () => null, ["student"])) ?? "",
    /^student:price_lookup_failed$/,
  );
});

test("student checkout is one-time payment, plus is subscription, no VAT tax collection", () => {
  const config = stripeTestConfig(testEnv)!;
  const student = checkoutParams(config, "student", "u1", null, "a@b.ee");
  assert.equal(student.mode, "payment"); // no subscription => never auto-charges
  assert.equal(student["line_items[0][price]"], "price_student");
  assert.equal(student.allow_promotion_codes, "false"); // no Student stacking
  const plus = checkoutParams(config, "plus_yearly", "u1", "cus_1", "a@b.ee");
  assert.equal(plus.mode, "subscription");
  assert.equal(plus["line_items[0][price]"], "price_plus_yearly");
  assert.equal(plus["metadata[plan]"], "plus");
  assert.equal(plus["metadata[billing_interval]"], "year");
  assert.equal(plus.allow_promotion_codes, "true");
  assert.equal(plus["automatic_tax[enabled]"], undefined); // not VAT-registered
  assert.equal(plus["tax_id_collection[enabled]"], undefined);
  const monthly = checkoutParams(config, "plus_monthly", "u1", "cus_1", "a@b.ee");
  assert.equal(monthly.mode, "subscription");
  assert.equal(monthly["line_items[0][price]"], "price_plus_monthly");
  assert.equal(monthly["metadata[plan]"], "plus"); // same entitlement
  assert.equal(monthly["metadata[billing_choice]"], "plus_monthly");
  assert.equal(monthly["metadata[billing_interval]"], "month");
  assert.equal(monthly["subscription_data[metadata][billing_interval]"], "month");
  assert.equal(monthly.allow_promotion_codes, "true");
  // Legacy checkout choice still maps to yearly; unknown choices rejected.
  assert.equal(parseBillingPlanChoice("plus"), "plus_yearly");
  assert.equal(parseBillingPlanChoice("plus_monthly"), "plus_monthly");
  assert.equal(parseBillingPlanChoice("bogus"), null);
  // Monthly checkout fails closed when its price env is not wired.
  const noMonthly = stripeTestConfig({ ...testEnv, STRIPE_PRICE_PLUS_MONTHLY: undefined })!;
  assert.throws(() => checkoutParams(noMonthly, "plus_monthly", "u1", null, "a@b.ee"), /not configured/);
  assert.equal(studentPeriodEnd(new Date("2026-12-29T00:00:00Z")).toISOString(), "2027-06-29T00:00:00.000Z");
});

test("webhook signature verifies raw body and rejects tampering/stale", () => {
  const body = JSON.stringify({ id: "evt_1" });
  const t = 1_800_000_000;
  const sig = createHmac("sha256", "whsec_dummy").update(`${t}.${body}`).digest("hex");
  assert.equal(verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_dummy", t), true);
  assert.equal(verifyStripeSignature(body + "x", `t=${t},v1=${sig}`, "whsec_dummy", t), false);
  assert.equal(verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_dummy", t + 1000), false);
});

test("withdrawal window is 14 days and refund is proportionate", () => {
  const paid = "2026-12-29T12:00:00Z";
  assert.equal(withdrawalEligible(paid, new Date("2027-01-12T12:00:00Z")), true);
  assert.equal(withdrawalEligible(paid, new Date("2027-01-13T12:00:01Z")), false);
  assert.equal(withdrawalEligible(null), false);
  // 7 of 365 days used on €84 => refund ~€82.39
  assert.equal(proportionateRefundCents(8400, paid, 365, new Date("2027-01-05T12:00:00Z")), 8239);
  // Monthly period drives refund maths: 7 of 30 days used on €9 => €6.90.
  assert.equal(billingPeriodDays("plus", "2026-12-29T12:00:00Z", "2027-01-28T12:00:00Z"), 30);
  assert.equal(billingPeriodDays("plus", "2026-12-29T12:00:00Z", "2027-12-29T12:00:00Z"), 365);
  assert.equal(billingPeriodDays("student", null, null), 182);
  assert.equal(billingPeriodDays("plus", null, null), 365);
  assert.equal(proportionateRefundCents(900, paid, 30, new Date("2027-01-05T12:00:00Z")), 690);
  const config = stripeTestConfig(testEnv)!;
  const plus = checkoutParams(config, "plus_monthly", "u1", null, "a@b.ee");
  assert.match(plus["custom_text[submit][message]"], /withdraw within 14 days/);
});

test("withdrawal within the first 24 hours refunds in full; after 24h day-ceil proportion applies", () => {
  // The live case that prompted the ruling (Aziz, 2026-12-30): paid
  // €6.30 at 15:17 EET, withdrew ~2h later, got €6.10 under day-ceil.
  // Same-day withdrawal must now refund the full amount paid.
  const livePaid = "2026-12-30T13:17:00Z"; // 15:17 EET
  const plus2h = new Date("2026-12-30T15:17:00Z");
  assert.equal(proportionateRefundCents(630, livePaid, 31, plus2h), 630);
  assert.deepEqual(
    planWithdrawalRefund({
      paymentIntentId: "pi_live", amountReceivedCents: 630, lastPaidAtIso: livePaid,
      plan: "plus", periodStartIso: livePaid, periodEndIso: "2027-01-30T13:17:00Z", now: plus2h,
    }),
    { ok: true, refundCents: 630, totalCents: 630 },
  );
  // +2h is full for every plan/interval sharing the helper.
  const paid = "2026-12-29T12:00:00Z";
  const at2h = new Date("2026-12-29T14:00:00Z");
  assert.equal(proportionateRefundCents(900, paid, 30, at2h), 900); // Plus monthly
  assert.equal(proportionateRefundCents(8400, paid, 365, at2h), 8400); // Plus yearly
  assert.equal(proportionateRefundCents(2400, paid, 182, at2h), 2400); // Student semester
  // Just inside the window is still full; exactly 24h is the first
  // proportionate instant (1 started day used).
  assert.equal(proportionateRefundCents(900, paid, 30, new Date("2026-12-30T11:59:00Z")), 900);
  assert.equal(proportionateRefundCents(900, paid, 30, new Date("2026-12-30T12:00:00Z")), 870);
  // +25h: 2 started days used, existing day-ceil proportion unchanged.
  const at25h = new Date("2026-12-30T13:00:00Z");
  assert.equal(proportionateRefundCents(900, paid, 30, at25h), 840);
  assert.equal(proportionateRefundCents(8400, paid, 365, at25h), 8354);
  assert.equal(proportionateRefundCents(2400, paid, 182, at25h), 2374);
  assert.equal(
    (planWithdrawalRefund({
      paymentIntentId: "pi_1", amountReceivedCents: 900, lastPaidAtIso: paid,
      plan: "plus", periodStartIso: paid, periodEndIso: "2027-01-28T12:00:00Z", now: at25h,
    }) as { refundCents: number }).refundCents,
    840,
  );
  assert.equal(
    (planWithdrawalRefund({
      paymentIntentId: "pi_1", amountReceivedCents: 8400, lastPaidAtIso: paid,
      plan: "plus", periodStartIso: paid, periodEndIso: "2027-12-29T12:00:00Z", now: at25h,
    }) as { refundCents: number }).refundCents,
    8354,
  );
  assert.equal(
    (planWithdrawalRefund({
      paymentIntentId: "pi_s", amountReceivedCents: 2400, lastPaidAtIso: paid,
      plan: "student", now: at25h,
    }) as { refundCents: number }).refundCents,
    2374,
  );
});

test("student paid semester clamps month-end instead of rolling into March", () => {
  assert.equal(studentPeriodEnd(new Date("2026-08-31T12:00:00Z")).toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(studentPeriodEnd(new Date("2026-08-29T12:00:00Z")).toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(studentPeriodEnd(new Date("2026-10-31T12:00:00Z")).toISOString(), "2027-04-30T12:00:00.000Z");
  assert.equal(studentPeriodEnd(new Date("2026-12-30T12:00:00Z")).toISOString(), "2027-06-30T12:00:00.000Z");
});

// --- Money P0 regression tests (2026-12-30) --------------------------------
import {
  billingModeState,
  checkoutBlockReason,
  checkoutFailureDisposition,
  existingRefundDecision,
  extractPaymentIntentId,
  inferBillingInterval,
  invoicePaidFields,
  invoiceSubscriptionId,
  livemodeMatches,
  planWithdrawalRefund,
  resolvePaymentIntentId,
  studentExtensionEnd,
  subscriptionEventApplies,
  validateCheckoutCompleted,
  withdrawalIdempotencyKey,
} from "./stripe-billing.ts";
import { readFileSync } from "node:fs";

test("withdrawal PI resolution: subscription PI null falls back to latest invoice", async () => {
  const calls: string[] = [];
  const fetcher = async (path: string) => {
    calls.push(path);
    if (path.startsWith("subscriptions/")) {
      return { id: "sub_1", latest_invoice: { id: "in_1", status: "paid", amount_paid: 8400, payment_intent: "pi_from_invoice" } };
    }
    return null;
  };
  assert.equal(
    await resolvePaymentIntentId(fetcher, { storedPaymentIntentId: null, subscriptionId: "sub_1", customerId: "cus_1" }),
    "pi_from_invoice",
  );
  // Basil shape: invoice.payments.data[].payment.payment_intent
  assert.equal(
    extractPaymentIntentId({ payments: { data: [{ payment: { payment_intent: "pi_basil" } }] } }),
    "pi_basil",
  );
  // Paid-invoice list fallback when latest_invoice is unexpanded/id-only.
  const listFetcher = async (path: string) =>
    path.startsWith("subscriptions/")
      ? { id: "sub_1", latest_invoice: "in_9" }
      : { data: [{ id: "in_9", status: "paid", amount_paid: 900, payment_intent: "pi_listed" }] };
  assert.equal(
    await resolvePaymentIntentId(listFetcher, { subscriptionId: "sub_1" }),
    "pi_listed",
  );
  // Stored PI (Student one-time) wins without any fetch.
  assert.equal(
    await resolvePaymentIntentId(async () => { throw new Error("must not fetch"); }, { storedPaymentIntentId: "pi_student" }),
    "pi_student",
  );
  // Unresolvable = null, never a fabricated €0 path.
  assert.equal(await resolvePaymentIntentId(async () => null, { subscriptionId: "sub_x" }), null);
  assert.ok(calls.length >= 1);
});

test("withdrawal PI resolution: Basil invoices expose the PI only via expanded payments (live 2026-12-30 regression)", async () => {
  // Model the REAL Basil API: an invoice carries neither payment_intent
  // (field removed) nor payments (sublist) unless the request expands
  // payments. The pre-fix resolver never expanded, so every live
  // subscription withdrawal resolved null -> 502 payment_intent_unresolved
  // (Aziz's first real Plus purchase, 30 Dec 2026, attempts 13:18/13:24/
  // 13:25 UTC all failed safe; no refund, no cancel).
  const basilInvoice = (path: string, expandKey: string) => ({
    id: "in_basil", status: "paid", amount_paid: 630,
    ...(path.includes(expandKey)
      ? { payments: { data: [{ payment: { payment_intent: "pi_basil_live" } }] } }
      : {}),
  });
  const calls: string[] = [];
  const fetcher = async (path: string) => {
    calls.push(path);
    if (path.startsWith("subscriptions/")) {
      return { id: "sub_live", latest_invoice: basilInvoice(path, "latest_invoice.payments") };
    }
    if (path.startsWith("invoices/in_basil")) return basilInvoice(path, "expand[]=payments");
    if (path.startsWith("invoices?")) {
      return { data: [basilInvoice(path, "data.payments")] };
    }
    return null;
  };
  assert.equal(
    await resolvePaymentIntentId(fetcher, {
      storedPaymentIntentId: null, subscriptionId: "sub_live", customerId: "cus_live",
      expectedAmountCents: 630, lastPaidAtIso: new Date().toISOString(),
    }),
    "pi_basil_live",
  );
  assert.ok(
    calls.some((p) => p.includes("expand[]=latest_invoice.payments")),
    `subscription fetch must expand latest_invoice.payments, got: ${calls.join(" | ")}`,
  );
  // List fallback must expand data.payments too.
  const listCalls: string[] = [];
  const listOnly = async (path: string) => {
    listCalls.push(path);
    if (path.startsWith("subscriptions/")) return { id: "sub_live", latest_invoice: "in_basil" };
    if (path.startsWith("invoices?")) return { data: [basilInvoice(path, "data.payments")] };
    return null;
  };
  assert.equal(
    await resolvePaymentIntentId(listOnly, { subscriptionId: "sub_live", expectedAmountCents: 630 }),
    "pi_basil_live",
  );
  assert.ok(
    listCalls.some((p) => p.startsWith("invoices?") && p.includes("expand[]=data.payments")),
    `invoice list fetch must expand data.payments, got: ${listCalls.join(" | ")}`,
  );
});

test("withdrawal refund decision never approves €0 on a paid plan", () => {
  const paid = "2026-12-29T12:00:00Z";
  const day7 = new Date("2027-01-05T12:00:00Z");
  // Plus yearly, monthly, Student partial-period maths.
  assert.deepEqual(
    planWithdrawalRefund({ paymentIntentId: "pi_1", amountReceivedCents: 8400, lastPaidAtIso: paid, plan: "plus", periodStartIso: paid, periodEndIso: "2027-12-29T12:00:00Z", now: day7 }),
    { ok: true, refundCents: 8239, totalCents: 8400 },
  );
  assert.equal(
    planWithdrawalRefund({ paymentIntentId: "pi_1", amountReceivedCents: 900, lastPaidAtIso: paid, plan: "plus", periodStartIso: paid, periodEndIso: "2027-01-28T12:00:00Z", now: day7 }).ok &&
    (planWithdrawalRefund({ paymentIntentId: "pi_1", amountReceivedCents: 900, lastPaidAtIso: paid, plan: "plus", periodStartIso: paid, periodEndIso: "2027-01-28T12:00:00Z", now: day7 }) as { refundCents: number }).refundCents,
    690,
  );
  assert.equal(
    (planWithdrawalRefund({ paymentIntentId: "pi_s", amountReceivedCents: 2400, lastPaidAtIso: paid, plan: "student", now: day7 }) as { refundCents: number }).refundCents,
    2308, // 7 of 182 days
  );
  // LAUNCH30 basis is amount actually paid (€58.80 / €6.30), not list.
  assert.equal(
    (planWithdrawalRefund({ paymentIntentId: "pi_1", amountReceivedCents: 5880, lastPaidAtIso: paid, plan: "plus", periodStartIso: paid, periodEndIso: "2027-12-29T12:00:00Z", now: day7 }) as { refundCents: number }).refundCents,
    5767,
  );
  assert.equal(
    (planWithdrawalRefund({ paymentIntentId: "pi_1", amountReceivedCents: 630, lastPaidAtIso: paid, plan: "plus", periodStartIso: paid, periodEndIso: "2027-01-28T12:00:00Z", now: day7 }) as { refundCents: number }).refundCents,
    483,
  );
  // Fail-safe cases: explicit reason, no approval.
  for (const bad of [
    { paymentIntentId: null, amountReceivedCents: 8400, lastPaidAtIso: paid, plan: "plus" },
    { paymentIntentId: "pi_1", amountReceivedCents: 0, lastPaidAtIso: paid, plan: "plus" },
    { paymentIntentId: "pi_1", amountReceivedCents: null, lastPaidAtIso: paid, plan: "plus" },
    { paymentIntentId: "pi_1", amountReceivedCents: 8400, lastPaidAtIso: null, plan: "plus" },
  ]) {
    const decision = planWithdrawalRefund({ ...bad, now: day7 });
    assert.equal(decision.ok, false);
  }
});

test("livemode and stored billing_mode guards quarantine test rows in live", () => {
  assert.equal(livemodeMatches("live", true), true);
  assert.equal(livemodeMatches("live", false), false);
  assert.equal(livemodeMatches("test", false), true);
  assert.equal(livemodeMatches("live", undefined), false);
  assert.equal(billingModeState("test", "live"), "mismatch");
  assert.equal(billingModeState("live", "live"), "match");
  assert.equal(billingModeState(null, "live"), "legacy-unknown");
  // Entitlement resolver: explicit mismatch grants nothing; legacy counts.
  const now = new Date("2026-12-30T12:00:00Z");
  assert.equal(resolvePlanId({ billingPlan: "plus", billingStatus: "active", billingMode: "test", expectedBillingMode: "live" }, now), "free");
  assert.equal(resolvePlanId({ billingPlan: "plus", billingStatus: "active", currentPeriodEnd: "2027-12-30T00:00:00Z", billingMode: "live", expectedBillingMode: "live" }, now), "plus");
  assert.equal(resolvePlanId({ billingPlan: "plus", billingStatus: "active", currentPeriodEnd: "2027-12-30T00:00:00Z", billingMode: null, expectedBillingMode: "live" }, now), "plus");
  // Garbage expiry fails closed instead of granting forever.
  assert.equal(resolvePlanId({ billingPlan: "plus", billingStatus: "active", currentPeriodEnd: "not-a-date" }, now), "free");
});

test("webhook checkout validation: paid/eur/amount/price, missing plan never Plus", () => {
  const config = stripeTestConfig(testEnv)!;
  const base = {
    id: "cs_1", mode: "subscription", currency: "eur", amount_total: 8400,
    payment_status: "paid",
    metadata: { user_id: "u1", plan: "plus", billing_choice: "plus_yearly", billing_interval: "year" },
  };
  assert.deepEqual(validateCheckoutCompleted(config, base, ["price_plus_yearly"]),
    { ok: true, plan: "plus", choice: "plus_yearly" });
  // LAUNCH30 discounted amount passes; over-list fails.
  assert.equal(validateCheckoutCompleted(config, { ...base, amount_total: 5880 }, ["price_plus_yearly"]).ok, true);
  assert.equal(validateCheckoutCompleted(config, { ...base, amount_total: 9999 }, ["price_plus_yearly"]).ok, false);
  assert.equal(validateCheckoutCompleted(config, { ...base, payment_status: "unpaid" }, ["price_plus_yearly"]).ok, false);
  assert.equal(validateCheckoutCompleted(config, { ...base, currency: "usd" }, ["price_plus_yearly"]).ok, false);
  assert.equal(validateCheckoutCompleted(config, { ...base, amount_total: 0 }, ["price_plus_yearly"]).ok, false);
  assert.equal(validateCheckoutCompleted(config, base, ["price_student"]).ok, false);
  assert.equal(validateCheckoutCompleted(config, base, null).ok, false);
  // Missing plan metadata: rejected, NOT defaulted to Plus.
  const noPlan = { ...base, metadata: { user_id: "u1" } };
  assert.deepEqual(validateCheckoutCompleted(config, noPlan, ["price_plus_yearly"]),
    { ok: false, reason: "missing_or_unknown_plan" });
  // Student one-time shape.
  const student = {
    id: "cs_2", mode: "payment", currency: "eur", amount_total: 2400,
    payment_status: "paid",
    metadata: { user_id: "u1", plan: "student", billing_choice: "student" },
  };
  assert.deepEqual(validateCheckoutCompleted(config, student, ["price_student"]),
    { ok: true, plan: "student", choice: "student" });
  assert.equal(validateCheckoutCompleted(config, { ...student, mode: "subscription" }, ["price_student"]).ok, false);
});

test("checkout duplicate/overlap guards; expired-active can re-buy", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const future = "2027-06-30T12:00:00Z";
  const past = "2026-12-01T12:00:00Z";
  const plusLive = { plan: "plus", status: "active", current_period_end: future, billing_mode: "live" };
  const studentLive = { plan: "student", status: "active", current_period_end: future, billing_mode: "live" };
  assert.ok(checkoutBlockReason(plusLive, "plus_yearly", "live", now));
  assert.ok(checkoutBlockReason(plusLive, "student", "live", now)); // no orphaning Plus
  assert.ok(checkoutBlockReason({ ...plusLive, status: "past_due" }, "plus_monthly", "live", now));
  assert.ok(checkoutBlockReason(studentLive, "plus_yearly", "live", now)); // no burning paid semester
  assert.ok(checkoutBlockReason(studentLive, "student", "live", now));
  // Expired-active never blocks re-purchase forever.
  assert.equal(checkoutBlockReason({ ...plusLive, current_period_end: past }, "plus_yearly", "live", now), null);
  assert.equal(checkoutBlockReason({ ...studentLive, current_period_end: past }, "student", "live", now), null);
  assert.equal(checkoutBlockReason({ ...studentLive, current_period_end: past }, "plus_yearly", "live", now), null);
  // Mode-mismatch row is quarantined: does not block a fresh live purchase.
  assert.equal(checkoutBlockReason({ ...plusLive, billing_mode: "test" }, "plus_yearly", "live", now), null);
  assert.equal(checkoutBlockReason(null, "student", "live", now), null);
});

test("student extension from max(now, current end); stale webhook guard", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  assert.equal(studentExtensionEnd("2027-03-30T12:00:00Z", now).toISOString(), "2027-09-30T12:00:00.000Z");
  assert.equal(studentExtensionEnd("2026-12-01T12:00:00Z", now).toISOString(), "2027-06-30T12:00:00.000Z");
  assert.equal(studentExtensionEnd(null, now).toISOString(), "2027-06-30T12:00:00.000Z");
  // Delayed subscription.deleted for an old sub must not kill paid Student.
  const studentRow = {
    plan: "student", status: "active", stripe_subscription_id: null,
    current_period_end: "2027-06-30T12:00:00Z", updated_at: "2026-12-30T12:00:00Z",
  };
  assert.equal(subscriptionEventApplies(studentRow,
    { type: "customer.subscription.deleted", subscriptionId: "sub_old", createdSeconds: 1798000000 }), false);
  // Other-subscription event ignored; same-subscription applies.
  const plusRow = { plan: "plus", status: "active", stripe_subscription_id: "sub_1", current_period_end: "2027-12-30T12:00:00Z", updated_at: "2026-12-30T12:00:00Z" };
  assert.equal(subscriptionEventApplies(plusRow,
    { type: "customer.subscription.updated", subscriptionId: "sub_2", createdSeconds: 1799000000 }), false);
  assert.equal(subscriptionEventApplies(plusRow,
    { type: "customer.subscription.updated", subscriptionId: "sub_1", createdSeconds: 1799000000 }), true);
  // Stale updated must not resurrect withdrawn Plus.
  const withdrawn = { plan: "free", status: "canceled", stripe_subscription_id: "sub_1", current_period_end: "2027-12-30T12:00:00Z", updated_at: "2026-12-30T12:00:00Z" };
  assert.equal(subscriptionEventApplies(withdrawn,
    { type: "customer.subscription.updated", subscriptionId: "sub_1", createdSeconds: Date.parse("2026-12-30T11:00:00Z") / 1000 }), false);
});

test("invoice.paid fields extract PI/paid-at/period in both API shapes", () => {
  const preBasil = invoicePaidFields({
    payment_intent: "pi_old", amount_paid: 8400, created: 1798000000,
    status_transitions: { paid_at: 1798000100 },
    lines: { data: [{ period: { start: 1798000000, end: 1829536000 } }] },
  });
  assert.equal(preBasil.paymentIntentId, "pi_old");
  assert.equal(preBasil.amountPaidCents, 8400);
  assert.equal(preBasil.paidAtIso, new Date(1798000100 * 1000).toISOString());
  assert.ok(preBasil.periodEndIso);
  const basil = invoicePaidFields({
    payments: { data: [{ payment: { payment_intent: "pi_new" } }] },
    amount_paid: 630, created: 1798000000, lines: { data: [] },
  });
  assert.equal(basil.paymentIntentId, "pi_new");
  assert.equal(basil.amountPaidCents, 630);
});

// --- Adversarial QA lane A regressions (H2-H7, 2026-12-30) ------------------

test("H3: unknown configured mode quarantines explicit-mode rows (fail closed)", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const row = { billingPlan: "plus", billingStatus: "active", currentPeriodEnd: "2027-12-30T00:00:00Z" };
  // BILLING_TEST_MODE unset/garbage => expectedBillingMode null: a test
  // row (and a live row) grants nothing until the mode is configured.
  assert.equal(resolvePlanId({ ...row, billingMode: "test", expectedBillingMode: null }, now), "free");
  assert.equal(resolvePlanId({ ...row, billingMode: "live", expectedBillingMode: null }, now), "free");
  assert.equal(resolvePlanId({ ...row, billingMode: "test" }, now), "free");
  // Matching explicit mode still grants; legacy null-mode row still
  // counts (migration-002 Dashboard audit is the launch gate for those).
  assert.equal(resolvePlanId({ ...row, billingMode: "live", expectedBillingMode: "live" }, now), "plus");
  assert.equal(resolvePlanId({ ...row, billingMode: null, expectedBillingMode: null }, now), "plus");
});

test("H2: legacy verified fake domain grants no Student entitlement", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const student = {
    studentVerified: true,
    studentExpiresAt: "2027-12-01T00:00:00Z",
    studentFreeUntil: "2027-01-27T12:00:00Z",
  };
  assert.equal(resolvePlanId({ ...student, studentDomainValid: false }, now), "free");
  assert.equal(resolvePlanId({ ...student, studentDomainValid: true }, now), "student");
  // Paid Plus is unaffected by the student domain signal.
  assert.equal(resolvePlanId({
    billingPlan: "plus", billingStatus: "active",
    currentPeriodEnd: "2027-12-30T00:00:00Z",
    billingMode: "live", expectedBillingMode: "live",
    ...student, studentDomainValid: false,
  }, now), "plus");
});

test("H4: monthly missing/inverted period stamps cannot over-refund", () => {
  const paid = "2026-12-29T12:00:00Z";
  const day7 = new Date("2027-01-05T12:00:00Z");
  // QA case: €9 monthly, 7 days used, missing stamps refunded 883c with
  // the yearly denominator. Interval inferred from amount => 30d => 690c.
  assert.equal(inferBillingInterval("plus", 900), "month");
  assert.equal(inferBillingInterval("plus", 630), "month");
  assert.equal(inferBillingInterval("plus", 8400), "year");
  assert.equal(inferBillingInterval("plus", 5880), "year");
  assert.equal(inferBillingInterval("student", 2400), "semester");
  assert.equal(billingPeriodDays("plus", null, null, { amountCents: 900 }), 30);
  assert.equal(billingPeriodDays("plus", null, null, { amountCents: 8400 }), 365);
  assert.equal(billingPeriodDays("plus", "2027-01-28T12:00:00Z", paid, { amountCents: 900 }), 30);
  // Yearly-looking span on a monthly payment is distrusted.
  assert.equal(billingPeriodDays("plus", paid, "2027-12-29T12:00:00Z", { amountCents: 900 }), 30);
  // Stored interval wins over amount inference.
  assert.equal(billingPeriodDays("plus", null, null, { interval: "month", amountCents: 8400 }), 30);
  const monthly = planWithdrawalRefund({
    paymentIntentId: "pi_1", amountReceivedCents: 900, lastPaidAtIso: paid,
    plan: "plus", now: day7,
  });
  assert.deepEqual(monthly, { ok: true, refundCents: 690, totalCents: 900 });
  // Stacked Student extension span (>195d) falls back to one semester.
  assert.equal(billingPeriodDays("student", paid, "2027-12-29T12:00:00Z", { amountCents: 2400 }), 182);
  // Refund is hard-bounded by amount paid, even same-instant.
  const instant = planWithdrawalRefund({
    paymentIntentId: "pi_1", amountReceivedCents: 900, lastPaidAtIso: paid,
    plan: "plus", now: new Date(paid),
  });
  assert.deepEqual(instant, { ok: true, refundCents: 900, totalCents: 900 });
});

test("H5: idempotency key per user+PI+amount; existing refund adopted, never stacked", () => {
  assert.equal(withdrawalIdempotencyKey("u1", "pi_1", 690), "withdraw-u1-pi_1-690");
  assert.notEqual(
    withdrawalIdempotencyKey("u1", "pi_1", 690),
    withdrawalIdempotencyKey("u1", "pi_1", 660),
  );
  assert.deepEqual(existingRefundDecision({ data: [] }, 690), { action: "proceed" });
  assert.deepEqual(existingRefundDecision(null, 690), { action: "proceed" });
  // Previous attempt's refund (retry after idempotency window): adopt.
  assert.deepEqual(
    existingRefundDecision({ data: [{ id: "re_1", amount: 690, status: "succeeded" }] }, 690),
    { action: "adopt", refundId: "re_1" },
  );
  // A different live refund on the PI: manual, never a second refund.
  assert.equal(
    existingRefundDecision({ data: [{ id: "re_2", amount: 100, status: "pending" }] }, 690).action,
    "manual",
  );
  // Failed/canceled refunds do not block a fresh attempt.
  assert.deepEqual(
    existingRefundDecision({ data: [{ id: "re_3", amount: 690, status: "failed" }] }, 690),
    { action: "proceed" },
  );
});

test("H6: PI fallback scoped by subscription/amount/period; €0 newest fails safe", async () => {
  const paidAt = "2026-12-29T12:00:00Z";
  const paidSecs = Date.parse(paidAt) / 1000;
  // €0 newest paid invoice: never walk back to the older invoice's PI.
  const zeroNewest = async (path: string) =>
    path.startsWith("subscriptions/")
      ? { id: "sub_1", latest_invoice: "in_2" }
      : { data: [
          { id: "in_2", status: "paid", amount_paid: 0, payment_intent: null },
          { id: "in_1", status: "paid", amount_paid: 900, payment_intent: "pi_older" },
        ] };
  assert.equal(await resolvePaymentIntentId(zeroNewest, { subscriptionId: "sub_1" }), null);
  // Amount mismatch: older unrelated PI is not substituted.
  const wrongAmount = async () => ({ data: [
    { id: "in_1", status: "paid", amount_paid: 8400, payment_intent: "pi_yearly",
      status_transitions: { paid_at: paidSecs } },
  ] });
  assert.equal(
    await resolvePaymentIntentId(wrongAmount, { customerId: "cus_1", expectedAmountCents: 900, lastPaidAtIso: paidAt }),
    null,
  );
  // Matching amount + paid-at resolves; other-subscription invoice skipped.
  const scoped = async () => ({ data: [
    { id: "in_x", status: "paid", amount_paid: 900, payment_intent: "pi_other_sub",
      subscription: "sub_other", status_transitions: { paid_at: paidSecs } },
    { id: "in_1", status: "paid", amount_paid: 900, payment_intent: "pi_right",
      subscription: "sub_1", status_transitions: { paid_at: paidSecs } },
  ] });
  assert.equal(
    await resolvePaymentIntentId(scoped, {
      customerId: "cus_1", subscriptionId: "sub_1",
      expectedAmountCents: 900, lastPaidAtIso: paidAt,
    }),
    "pi_right",
  );
  // Paid far from the stored paid-at (older cycle) is not this payment.
  const stale = async () => ({ data: [
    { id: "in_old", status: "paid", amount_paid: 900, payment_intent: "pi_stale",
      status_transitions: { paid_at: paidSecs - 40 * 86400 } },
  ] });
  assert.equal(
    await resolvePaymentIntentId(stale, { customerId: "cus_1", expectedAmountCents: 900, lastPaidAtIso: paidAt }),
    null,
  );
  // Malformed stored PI is not trusted; resolution falls through.
  assert.equal(
    await resolvePaymentIntentId(scoped, {
      storedPaymentIntentId: "not-a-pi", customerId: "cus_1",
      subscriptionId: "sub_1", expectedAmountCents: 900, lastPaidAtIso: paidAt,
    }),
    "pi_right",
  );
  // Basil invoice subscription extraction.
  assert.equal(
    invoiceSubscriptionId({ parent: { subscription_details: { subscription: "sub_basil" } } }),
    "sub_basil",
  );
  assert.equal(invoiceSubscriptionId({ subscription: "sub_old" }), "sub_old");
});

test("H7: paid-but-unapplied checkout retries (500), unpaid is ignored (200)", () => {
  assert.equal(
    checkoutFailureDisposition({ payment_status: "paid", amount_total: 9999 }),
    "retry_500",
  );
  assert.equal(
    checkoutFailureDisposition({ payment_status: "unpaid", amount_total: 8400 }),
    "ignore_200",
  );
  assert.equal(
    checkoutFailureDisposition({ payment_status: "no_payment_required", amount_total: 0 }),
    "ignore_200",
  );
  assert.equal(checkoutFailureDisposition(null), "ignore_200");
  // Route wiring: paid failures throw (event row deleted, Stripe
  // retries) with an ALERT log line; foreign/test events stay 200.
  const webhook = readFileSync(
    new URL("../app/api/billing/webhook/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(webhook, /ALERT paid_checkout_unapplied/);
  assert.match(webhook, /throw new Error\(`paid_checkout_unapplied:/);
  assert.match(webhook, /ignored: "livemode_mismatch"/);
  assert.doesNotMatch(webhook, /ignored: validation\.reason[\s\S]{0,80}student_while_plus_live/);
});

test("H2/H3/H5 route wiring (source guard)", () => {
  const checkout = readFileSync(
    new URL("../app/api/billing/checkout/route.ts", import.meta.url),
    "utf8",
  );
  // Checkout student gate fail-closed: no null-expiry/free-until opens.
  assert.match(checkout, /storedStudentEmailStillQualifies/);
  assert.match(checkout, /parseStudentDate\(verification\?\.expires_at\)/);
  assert.doesNotMatch(checkout, /!verification\.expires_at \|\|/);
  assert.doesNotMatch(checkout, /!verification\?\.free_semester_ends_at \|\|/);

  const guard = readFileSync(new URL("./api-guard.ts", import.meta.url), "utf8");
  assert.match(guard, /studentDomainValid: storedStudentEmailStillQualifies/);

  const status = readFileSync(
    new URL("../app/api/billing/status/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(status, /studentDomainValid: storedStudentEmailStillQualifies/);
  assert.match(status, /storedMode !== expectedMode/);

  const withdraw = readFileSync(
    new URL("../app/api/billing/withdraw/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(withdraw, /withdrawalIdempotencyKey\(guard\.userId!, paymentIntentId, refundCents\)/);
  assert.match(withdraw, /existingRefundDecision/);
  assert.match(withdraw, /withdrawal_refund_id/);
  assert.match(withdraw, /expectedAmountCents: billing\.last_paid_amount_cents/);
});

test("invoice.payment_failed past_due: grace keeps Plus, no instant kill, no unpaid grant", () => {
  assert.equal(PAST_DUE_GRACE_DAYS, 7);
  // Renewal failed 2027-01-29, period NOT yet rolled in our row:
  // paid period 2026-12-29 -> 2027-01-29, lastPaidAt at its start.
  const notRolled = {
    billingPlan: "plus", billingStatus: "past_due",
    currentPeriodStart: "2026-12-29T12:00:00Z",
    currentPeriodEnd: "2027-01-29T12:00:00Z",
    lastPaidAt: "2026-12-29T12:00:00Z",
    billingMode: "live", expectedBillingMode: "live" as const,
  };
  // Day of failure and through grace: still Plus.
  assert.equal(resolvePlanId(notRolled, new Date("2027-01-29T13:00:00Z")), "plus");
  assert.equal(resolvePlanId(notRolled, new Date("2027-02-05T12:00:00Z")), "plus");
  // Grace over (paid end + 7d): Free, not Plus forever.
  assert.equal(resolvePlanId(notRolled, new Date("2027-02-06T12:00:00Z")), "free");
  assert.equal(
    pastDueGraceEndsAt(notRolled, new Date("2027-01-29T13:00:00Z"))?.toISOString(),
    "2027-02-05T12:00:00.000Z",
  );
  // Period ROLLED by subscription.updated: row now shows the unpaid
  // period 2027-01-29 -> 2027-02-28, lastPaidAt still 2026-12-29.
  // Grace must anchor to the paid period end (2027-01-29), not grant
  // the whole unpaid month.
  const rolled = {
    ...notRolled,
    currentPeriodStart: "2027-01-29T12:00:00Z",
    currentPeriodEnd: "2027-02-28T12:00:00Z",
  };
  assert.equal(resolvePlanId(rolled, new Date("2027-02-03T12:00:00Z")), "plus");
  assert.equal(resolvePlanId(rolled, new Date("2027-02-20T12:00:00Z")), "free");
  // Yearly renewal failure: same rule at year scale.
  const yearly = {
    billingPlan: "plus", billingStatus: "past_due",
    currentPeriodStart: "2027-12-29T12:00:00Z",
    currentPeriodEnd: "2028-12-29T12:00:00Z",
    lastPaidAt: "2026-12-29T12:00:00Z",
    billingMode: "live", expectedBillingMode: "live" as const,
  };
  assert.equal(resolvePlanId(yearly, new Date("2028-01-03T12:00:00Z")), "plus");
  assert.equal(resolvePlanId(yearly, new Date("2028-02-01T12:00:00Z")), "free");
  // First-invoice failure: never paid, period a month out. No grace,
  // no unpaid Plus — with or without a stale lastPaidAt.
  const firstInvoice = {
    billingPlan: "plus", billingStatus: "past_due",
    currentPeriodStart: "2027-01-29T12:00:00Z",
    currentPeriodEnd: "2027-02-28T12:00:00Z",
    lastPaidAt: null,
    billingMode: "live", expectedBillingMode: "live" as const,
  };
  assert.equal(resolvePlanId(firstInvoice, new Date("2027-01-30T12:00:00Z")), "free");
  assert.equal(
    resolvePlanId({ ...firstInvoice, lastPaidAt: "2025-06-01T12:00:00Z" }, new Date("2027-01-30T12:00:00Z")),
    "free",
  );
  // Fallback requires paid proof (QA P2): period_end just passed with
  // NO lastPaidAt grants nothing; with lastPaidAt at the paid period's
  // start it grants the grace window; a future period_end never does.
  const fallback = {
    billingPlan: "plus", billingStatus: "past_due",
    currentPeriodEnd: "2027-01-29T12:00:00Z",
    billingMode: "live", expectedBillingMode: "live" as const,
  };
  assert.equal(resolvePlanId(fallback, new Date("2027-02-02T12:00:00Z")), "free");
  assert.equal(
    resolvePlanId({ ...fallback, lastPaidAt: "2026-12-29T12:00:00Z" }, new Date("2027-02-02T12:00:00Z")),
    "plus",
  );
  assert.equal(resolvePlanId(fallback, new Date("2027-02-20T12:00:00Z")), "free");
  assert.equal(
    resolvePlanId({ ...fallback, currentPeriodEnd: "2027-02-28T12:00:00Z" }, new Date("2027-01-30T12:00:00Z")),
    "free",
  );
  // Student is one-time (no subscription): past_due never grants it.
  assert.equal(
    resolvePlanId({ ...notRolled, billingPlan: "student" }, new Date("2027-01-30T12:00:00Z")),
    "free",
  );
  // Mode quarantine still wins over grace (test row in live mode).
  assert.equal(
    resolvePlanId({ ...notRolled, billingMode: "test" }, new Date("2027-01-30T12:00:00Z")),
    "free",
  );
  // Canceled is canceled, grace or not.
  assert.equal(
    resolvePlanId({ ...notRolled, billingStatus: "canceled" }, new Date("2027-01-30T12:00:00Z")),
    "free",
  );
});

test("past-due fallback: lastPaidAt must be a plausible paid-period anchor (wave-3)", () => {
  const fallback = {
    billingPlan: "plus", billingStatus: "past_due",
    currentPeriodEnd: "2027-01-29T12:00:00Z",
    billingMode: "live", expectedBillingMode: "live" as const,
  };
  const now = new Date("2027-02-02T12:00:00Z");
  // QA repro shape: period_end just passed, NO payment proof at all.
  assert.equal(resolvePlanId(fallback, now), "free");
  // Stale lastPaidAt 200 days before period_end is not this period's
  // anchor (older subscription): proximity alone grants nothing.
  assert.equal(resolvePlanId({ ...fallback, lastPaidAt: "2026-07-13T12:00:00Z" }, now), "free");
  // Zero-length span (paid at period_end) is not a paid period either.
  assert.equal(resolvePlanId({ ...fallback, lastPaidAt: "2027-01-29T12:00:00Z" }, now), "free");
  // Two-period span (61d) is not one paid period.
  assert.equal(resolvePlanId({ ...fallback, lastPaidAt: "2026-11-29T12:00:00Z" }, now), "free");
  // Genuine anchors: one month (31d) and one year (365d) before end.
  assert.equal(resolvePlanId({ ...fallback, lastPaidAt: "2026-12-29T12:00:00Z" }, now), "plus");
  assert.equal(resolvePlanId({ ...fallback, lastPaidAt: "2026-01-29T12:00:00Z" }, now), "plus");
  // Even with an anchor, grace ends 7 days after the paid period end.
  assert.equal(
    resolvePlanId({ ...fallback, lastPaidAt: "2026-12-29T12:00:00Z" }, new Date("2027-02-06T12:00:00Z")),
    "free",
  );
});

test("webhook payment_failed wiring + sandbox-to-production failure order (source guard)", () => {
  const webhook = readFileSync(
    new URL("../app/api/billing/webhook/route.ts", import.meta.url),
    "utf8",
  );
  // Handler exists, scoped to the matching Plus subscription, and a
  // DB error throws (500 + Stripe retry) instead of silently eating
  // the event; canceled rows cannot be resurrected into grace.
  assert.match(webhook, /event\.type === "invoice\.payment_failed"/);
  assert.match(webhook, /payment_failed_update_failed/);
  assert.match(webhook, /\.in\("status", \["active", "trialing", "past_due", "incomplete"\]\)/);
  assert.match(webhook, /payment_failed matched no Plus row/);
  // Signature verification runs before the livemode guard: sandbox
  // deliveries to the production endpoint fail 400 invalid signature
  // (different endpoint secret), never 200 livemode_mismatch. The
  // guard's 200-ignored path needs this deployment's own secret.
  const signatureAt = webhook.indexOf("verifySignature(rawBody");
  const livemodeAt = webhook.indexOf("livemodeMatches(config.mode");
  assert.ok(signatureAt >= 0 && livemodeAt > signatureAt);
  assert.match(webhook, /Invalid signature\." \}, \{ status: 400 \}/);
});
