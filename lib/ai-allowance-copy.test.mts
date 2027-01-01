import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Aziz live spot, 30 Dec 2026: plan AI-allowance wording must be identical on
// every surface. Canonical forms (only these):
//   Free    "15 AI planning actions a month"
//   Student "150 AI planning actions a month"
//   Plus    "300 fair-use AI planning actions a month"  (fair-use ONLY on Plus)
// Any line stating a 15/150/300 allowance in a non-canonical form fails here.
// Generic uses of "AI actions" (daily sub-caps, screenshot = 3, the usage-meter
// label) are not allowance lines and are out of scope for this guard.
const FILES = [
  "app/terms/page.tsx",
  "app/onboarding/page.tsx",
  "app/pricing/page.tsx",
  "app/trial/page.tsx",
  "app/trial/layout.tsx",
  "app/best-ai-planner-for-working-students/page.tsx",
  "app/blog/page.tsx",
  "app/compare/[slug]/page.tsx",
  "components/membership/MembershipPage.tsx",
  "lib/blog-posts.ts",
  "public/llms.txt",
];

const CANONICAL = [
  "15 AI planning actions a month",
  "150 AI planning actions a month",
  "300 fair-use AI planning actions a month",
];

// An allowance mention: a cap number tied to AI actions in any wording.
const ALLOWANCE = /\b(15|150|300)\s+(fair-use\s+)?AI\s+(planning\s+)?actions?\b[^\n]{0,24}?(a month|\/month|per month)/g;

test("every plan-allowance line uses a canonical form", () => {
  for (const file of FILES) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(ALLOWANCE)) {
      assert.ok(
        CANONICAL.some((c) => match[0].startsWith(c) || text.slice(match.index, match.index + c.length) === c),
        `${file}: non-canonical allowance wording "${match[0]}" — use one of: ${CANONICAL.join(" | ")}`,
      );
    }
    // Short forms are banned outright in these files.
    assert.doesNotMatch(text, /\b(15|150|300)( fair-use)? AI actions\b/, `${file}: short "AI actions" allowance form`);
    assert.doesNotMatch(text, /\b(15|150|300)( fair-use)? AI (planning )?actions\/month/, `${file}: "/month" allowance form`);
  }
});

test("fair-use appears only attached to the Plus 300 allowance", () => {
  for (const file of FILES) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/\b(15|150) fair-use/g)) {
      assert.fail(`${file}: "fair-use" attached to the ${match[1]} allowance — fair-use is Plus-only wording`);
    }
  }
});

test("canonical allowance forms are present where plans are sold", () => {
  assert.match(readFileSync("app/pricing/page.tsx", "utf8"), /300 fair-use AI planning actions a month/);
  assert.match(readFileSync("components/membership/MembershipPage.tsx", "utf8"), /300 fair-use AI planning actions a month/);
  assert.match(readFileSync("components/membership/MembershipPage.tsx", "utf8"), /150 AI planning actions a month/);
  assert.match(readFileSync("app/terms/page.tsx", "utf8"), /15 AI planning actions a month/);
});

test("imports are framed as not metered with the fair-use numbers (§8)", () => {
  // Settled 1 Jan 2027: syllabus + rota imports draw from a per-semester
  // fair-use bucket (Free 25 / Student 75 / Plus 100), NOT from AI
  // credits. The retired framing — an import simply "counts as 3
  // actions" — must not survive on any public surface; the 3-action
  // weight may only appear as the overage price past the limit.
  const pricing = readFileSync("app/pricing/page.tsx", "utf8");
  const terms = readFileSync("app/terms/page.tsx", "utf8");
  for (const [name, text] of [["pricing", pricing], ["terms", terms]] as const) {
    assert.match(text, /imports are not metered/, `${name}: missing "not metered" import framing`);
    assert.match(text, /25 imports a semester on Free, 75 on Student and 100 on Plus/, `${name}: fair-use import numbers missing or wrong`);
    assert.doesNotMatch(text, /import counts as 3/, `${name}: retired 3-action import price`);
  }
  // The word "unlimited" must never describe imports or AI allowances.
  for (const file of FILES) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/unlimited/gi)) {
      const context = text.slice(Math.max(0, match.index - 80), match.index + 40);
      assert.ok(/never|not\b|no\b|rather than|n['’]t/i.test(context), `${file}: "unlimited" without negation near "${context.trim()}"`);
    }
  }
});
