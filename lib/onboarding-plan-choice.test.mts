import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Overnight QA P0 #6 (onboarding paywall theatre) + P1 plan-choice drop:
// selecting Plus/Student in onboarding must route to the real Membership
// checkout/verification surface with intent preserved, grant no entitlement,
// and charge nothing. Free routes to Today. No Plus trial (Aziz, 30 Dec
// 2026); student first month free, then €24/semester, never auto-charged.
// NOTE for coordinator: register this file in package.json "test" script.
const page = readFileSync("app/onboarding/page.tsx", "utf8");

test("plan choice routes Plus/Student to Membership, Free to Today", () => {
  assert.match(page, /free: \{ href: "\/today"/);
  assert.match(page, /student: \{ href: "\/membership\?plan=student#uni-email"/);
  assert.match(page, /plus: \{ href: "\/membership\?plan=plus"/);
  // Primary CTA follows the chosen plan; no unconditional /today route.
  assert.match(page, /onClick=\{\(\) => finish\(PLAN_NEXT\[plan\]\.href\)\}/);
  // The only direct /today replace is the already-onboarded bounce
  // (item 12 duplicate guard), never the plan-choice finish path.
  assert.match(page, /hasCompletedOnboarding\(metadata\)\) \{ router\.replace\("\/today"\)/);
  assert.equal((page.match(/router\.replace\("\/today"\)/g) ?? []).length, 1);
});

test("onboarding grants no entitlement and charges nothing", () => {
  // Intent is recorded only; entitlement comes from Membership.
  assert.match(page, /complete\(plan\)/);
  assert.match(page, /Nothing is charged here and Plus does not start yet/);
  assert.match(page, /Nothing is charged here and no student entitlement starts yet/);
  assert.match(page, /you stay on Free until you complete checkout in Membership/);
  assert.match(page, /you stay on Free until you verify your university email in Membership/);
  // No checkout/verification call is faked from onboarding itself.
  assert.doesNotMatch(page, /\/api\/billing\/checkout|\/api\/student\/verification/);
});

test("decided pricing copy: no Plus trial, student first month free", () => {
  assert.match(page, /there is no Plus trial/);
  assert.match(page, /Plus is €9\/month or €84\/year, paid from day one/);
  assert.match(page, /first student month is free, then €24\/semester, never auto-charged/);
  assert.match(page, /15 AI planning actions a month/);
  assert.doesNotMatch(page, /14-day|first semester free|start (your |plus |student )?trial/i);
});

test("invalid restored draft plan cannot break the plan step", () => {
  // Validation moved to lib/onboarding-draft.ts parseDraft (item 12);
  // behaviour pinned in lib/onboarding-activation.test.mts.
  const draft = readFileSync("lib/onboarding-draft.ts", "utf8");
  assert.match(draft, /PLANS\.includes\(r\.plan as string\)/);
  assert.match(page, /parseDraft\(localStorage\.getItem\(draftKey\(uid\)\)\)/);
});
