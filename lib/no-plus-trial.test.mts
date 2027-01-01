import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Aziz, 30 Dec 2026: no Plus trial. Free already includes 15 AI actions/month,
// so a trial only adds AI cost. The /trial route is a no-account demo only.
const USER_FACING = [
  "app/trial/layout.tsx",
  "app/trial/page.tsx",
  "app/onboarding/page.tsx",
  "app/pricing/page.tsx",
  "app/terms/page.tsx",
  "app/not-found.tsx",
  "components/marketing/MarketingShell.tsx",
  "components/membership/MembershipPage.tsx",
];
const FORBIDDEN = [
  /14-day free trial/i,
  /free for 14 days/i,
  /start your trial/i,
  /start (plus|student) trial/i,
  />free trial</i,
  />trial</i,
  /trial_period_days/,
];

test("no Plus trial claims in user-facing copy or checkout", () => {
  for (const file of [...USER_FACING, "lib/stripe-billing.ts", "app/api/billing/checkout/route.ts"]) {
    const text = readFileSync(file, "utf8");
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(text, pattern, `${file} must not claim a trial (${pattern})`);
    }
  }
});

test("pricing plan CTAs match each plan's real model (bug #79)", () => {
  const page = readFileSync("app/pricing/page.tsx", "utf8");
  // One honest CTA per plan: Free is free, Student starts with a free month,
  // Plus is paid from day one and must never be labelled "Start free".
  assert.match(page, /"Start free"/);
  assert.match(page, /"Start free month"/);
  assert.match(page, /"Start Plus — €9\/mo, no trial"/);
  assert.equal(
    (page.match(/"Start free"/g) ?? []).length,
    1,
    'only the Free plan may carry the plain "Start free" CTA',
  );
  // The false claims found live on 1 Jan 2027 must not come back:
  // no 14-day trial of anything, and Plus is never "unlimited".
  assert.doesNotMatch(page, /14-day free trial/i);
  assert.doesNotMatch(page, /unlimited AI actions/i);
  assert.doesNotMatch(page, /no monthly action cap/i);
  assert.match(page, /300 fair-use AI planning actions a month/);
});

test("Free 15 AI actions/month remains the free offer", () => {
  assert.match(readFileSync("lib/billing.ts", "utf8"), /free: \{[^}]*aiMonthlyCap: 15/);
  assert.match(readFileSync("app/pricing/page.tsx", "utf8"), /15 AI/);
  assert.match(readFileSync("app/onboarding/page.tsx", "utf8"), /15 AI planning actions a month/);
});
