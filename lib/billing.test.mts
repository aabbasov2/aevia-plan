import assert from "node:assert/strict";
import test from "node:test";
import { PLANS, resolvePlanId } from "./billing.ts";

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
