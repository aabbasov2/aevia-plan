import assert from "node:assert/strict";
import test from "node:test";
import { createHmac } from "node:crypto";
import { PLANS, resolvePlanId } from "./billing.ts";
import { checkoutParams, proportionateRefundCents, stripeTestConfig, studentPeriodEnd, verifyStripeSignature, withdrawalEligible } from "./stripe-billing.ts";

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
  STRIPE_PRICE_PLUS_YEARLY: "price_plus",
  STRIPE_PRICE_STUDENT_SEMESTER: "price_student",
};

test("stripe config is test-key-only and explicitly gated", () => {
  assert.ok(stripeTestConfig(testEnv));
  assert.equal(stripeTestConfig({ ...testEnv, STRIPE_SECRET_KEY: "sk_live_dummy" }), null);
  assert.equal(stripeTestConfig({ ...testEnv, BILLING_TEST_MODE: undefined }), null);
  assert.equal(stripeTestConfig({ ...testEnv, STRIPE_WEBHOOK_SECRET: "" }), null);
});

test("student checkout is one-time payment, plus is subscription, tax on", () => {
  const config = stripeTestConfig(testEnv)!;
  const student = checkoutParams(config, "student", "u1", null, "a@b.ee");
  assert.equal(student.mode, "payment"); // no subscription => never auto-charges
  assert.equal(student["line_items[0][price]"], "price_student");
  const plus = checkoutParams(config, "plus", "u1", "cus_1", "a@b.ee");
  assert.equal(plus.mode, "subscription");
  assert.equal(plus["automatic_tax[enabled]"], "true");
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
  const config = stripeTestConfig(testEnv)!;
  const plus = checkoutParams(config, "plus", "u1", null, "a@b.ee");
  assert.match(plus["custom_text[submit][message]"], /withdraw within 14 days/);
});
