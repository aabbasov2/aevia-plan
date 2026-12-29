import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { PLANS, resolvePlanId } from "./billing.ts";
import { billingPeriodDays, checkoutParams, parseBillingPlanChoice, proportionateRefundCents, stripeTestConfig, studentPeriodEnd, verifyStripeSignature, withdrawalEligible } from "./stripe-billing.ts";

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
  assert.equal(
    resolvePlanId({ billingPlan: "plus", billingStatus: "active" }, now),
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
  assert.equal(resolvePlanId({ studentVerified: true }, now), "student");
  // Free semester over but verification still valid: Free until paid.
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
      { billingPlan: "plus", billingStatus: "trialing", studentVerified: true },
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

test("student checkout is one-time payment, plus is subscription, tax on", () => {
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
  assert.equal(plus["automatic_tax[enabled]"], "true");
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
