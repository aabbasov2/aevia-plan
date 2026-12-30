import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { LAUNCH30, LAUNCH30_FULL_TERMS, LAUNCH30_SHORT_LINE } from "./promotion-terms.ts";
import { checkoutParams, stripeTestConfig } from "./stripe-billing.ts";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("LAUNCH30 draft values: 30% first Plus payment, cap, expiry, prices", () => {
  assert.equal(LAUNCH30.code, "LAUNCH30");
  assert.equal(LAUNCH30.percentOff, 30);
  assert.equal(LAUNCH30.maxRedemptions, 100);
  assert.match(LAUNCH30.endsAt, /31 January 2027 at 23:59 \(Europe\/Tallinn\)/);
  assert.equal(LAUNCH30.plusMonthlyEur * 0.7, LAUNCH30.plusMonthlyDiscountedEur);
  assert.equal(LAUNCH30.plusYearlyEur * 0.7, LAUNCH30.plusYearlyDiscountedEur);
  assert.equal(LAUNCH30.termsPath, "/terms#launch30");
  // Short line carries every material limit, not just the discount.
  for (const phrase of [
    "30% off your first Aevia Plus payment",
    "New Plus subscribers only",
    "one use per customer",
    "first 100 redemptions",
    "31 January 2027",
    "does not apply to Student",
    "cannot be combined",
    "Renews at the standard price unless cancelled",
  ]) {
    assert.ok(LAUNCH30_SHORT_LINE.includes(phrase), phrase);
  }
  assert.equal(LAUNCH30_FULL_TERMS.length, 9);
  assert.match(LAUNCH30_FULL_TERMS.join("\n"), /€9 → €6\.30/);
  assert.match(LAUNCH30_FULL_TERMS.join("\n"), /€84 → €58\.80/);
  assert.match(LAUNCH30_FULL_TERMS.join("\n"), /amount actually paid/);
});

test("short line + terms link on pricing, Membership checkout entry, Terms", () => {
  const pricing = read("app/pricing/page.tsx");
  assert.ok(pricing.includes("LAUNCH30_SHORT_LINE"));
  assert.ok(pricing.includes("Full LAUNCH30 terms"));
  assert.ok(pricing.includes("LAUNCH30.termsPath"));

  const membership = read("components/membership/MembershipPage.tsx");
  assert.ok(membership.includes("LAUNCH30_SHORT_LINE"));
  assert.ok(membership.includes("Full LAUNCH30 terms"));
  assert.ok(membership.includes("LAUNCH30.termsPath"));

  const terms = read("app/terms/page.tsx");
  assert.ok(terms.includes('id="launch30"'));
  assert.ok(terms.includes("LAUNCH30_FULL_TERMS"));
  assert.ok(terms.includes("LAUNCH30_SHORT_LINE"));
});

test("Stripe checkout: promo codes Plus-only, terms URL at Plus payment", () => {
  const config = stripeTestConfig({
    BILLING_TEST_MODE: "true",
    STRIPE_SECRET_KEY: "sk_test_dummy",
    STRIPE_WEBHOOK_SECRET: "whsec_dummy",
    STRIPE_PRICE_PLUS_YEARLY: "price_plus_yearly",
    STRIPE_PRICE_PLUS_MONTHLY: "price_plus_monthly",
    STRIPE_PRICE_STUDENT_SEMESTER: "price_student",
  })!;
  for (const choice of ["plus_monthly", "plus_yearly"] as const) {
    const params = checkoutParams(config, choice, "u1", null, "a@b.ee");
    assert.equal(params.allow_promotion_codes, "true");
    assert.ok(
      params["custom_text[submit][message]"].includes(
        "LAUNCH30 terms: aeviaplan.com/terms#launch30",
      ),
    );
    assert.match(params["custom_text[submit][message]"], /withdraw within 14 days/);
  }
  const student = checkoutParams(config, "student", "u1", null, "a@b.ee");
  assert.equal(student.allow_promotion_codes, "false"); // no Student stacking
  assert.ok(!student["custom_text[submit][message]"].includes("LAUNCH30"));
});
