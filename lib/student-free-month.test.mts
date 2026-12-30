import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { STUDENT_FREE_MONTHS, verifiedFields } from "./student-verification.ts";

// Aziz, 30 Dec 2026: student free period is 1 MONTH, then €24/semester,
// never auto-charged, drop to Free. Shortened from first semester free.
// Existing grants keep their promised end date; no new semester-free claims.
const USER_FACING = [
  "app/layout.tsx",
  "app/signup/page.tsx",
  "app/onboarding/page.tsx",
  "app/pricing/page.tsx",
  "app/terms/page.tsx",
  "app/trial/page.tsx",
  "app/for-working-students/page.tsx",
  "app/compare/[slug]/page.tsx",
  "app/et/page.tsx",
  "app/api/billing/checkout/route.ts",
  "components/membership/MembershipPage.tsx",
  "lib/billing.ts",
  "lib/welcome-email.ts",
  "lib/brand-structured-data.ts",
  "lib/student-verification.ts",
];
const FORBIDDEN = [
  /first semester free/i,
  /first student semester/i,
  /free semester/i,
  /semester is free/i,
  /esimene semester tasuta/i,
];

test("no first-semester-free claims remain in user-facing copy", () => {
  for (const file of USER_FACING) {
    const text = readFileSync(file, "utf8");
    for (const pattern of FORBIDDEN) {
      assert.doesNotMatch(text, pattern, `${file} must not promise a free semester (${pattern})`);
    }
  }
});

test("student free period is one calendar month, granted once", () => {
  assert.equal(STUDENT_FREE_MONTHS, 1);
  const first = verifiedFields(
    { free_semester_ends_at: null },
    new Date("2026-12-30T00:00:00Z"),
  );
  assert.equal(first.free_semester_ends_at, "2027-01-30T00:00:00.000Z");
  // Re-verification never mints a second free month.
  const again = verifiedFields(
    { free_semester_ends_at: first.free_semester_ends_at },
    new Date("2028-01-15T00:00:00Z"),
  );
  assert.equal(again.free_semester_ends_at, "2027-01-30T00:00:00.000Z");
});

test("first-month-free then €24/semester never-auto-charged is stated", () => {
  assert.match(readFileSync("app/pricing/page.tsx", "utf8"), /First month free/);
  assert.match(readFileSync("app/pricing/page.tsx", "utf8"), /€24 per semester/);
  assert.match(readFileSync("app/terms/page.tsx", "utf8"), /first month free \(once per verified student\)/);
  assert.match(readFileSync("lib/welcome-email.ts", "utf8"), /first month free, then €24\/semester/);
  assert.match(readFileSync("components/membership/MembershipPage.tsx", "utf8"), /First month free after verification/);
});
