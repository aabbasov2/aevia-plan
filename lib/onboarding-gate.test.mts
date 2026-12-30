import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  ONBOARDING_GATE_CUTOFF_MS,
  ONBOARDING_GATED_APP_ROUTES,
  needsOnboarding,
  needsOnboardingFromClaims,
  shouldGateToOnboarding,
} from "./onboarding-gate.ts";
import { APP_ROUTES } from "./public-routes.ts";

// Wave-3 regression tests for QA P1 #7: the gate must apply on every
// entry path, the cutoff must be deploy-time (not future), and the
// grandfather case must be exactly "welcomed before the gate shipped".

const BEFORE_GATE = "2026-12-01T10:00:00.000Z"; // created + welcomed pre-gate
const AT_GATE = new Date(ONBOARDING_GATE_CUTOFF_MS).toISOString();
const AFTER_GATE = "2026-12-30T11:30:00.000Z"; // after the 10:45Z cutoff

test("cutoff is deploy-time, not in the future", () => {
  // The wave-2 bug: cutoff 2026-12-31 grandfathered post-deploy
  // abandoners. The shipped constant must sit at the 2026-12-30 fix
  // landing (12:45 EET), never after it.
  assert.equal(AT_GATE, "2026-12-30T10:45:00.000Z");
  assert.ok(ONBOARDING_GATE_CUTOFF_MS < Date.parse("2026-12-31T00:00:00.000Z"));
});

test("entry paths: /, /signin, /signup all gate a never-onboarded user", () => {
  for (const path of ["/", "/signin", "/signup"]) {
    assert.equal(shouldGateToOnboarding(path, {}), true, path);
    assert.equal(shouldGateToOnboarding(path, undefined), true, path);
  }
});

test("direct app routes gate a never-onboarded user (deep-link bypass)", () => {
  for (const path of ["/today", "/calendar", "/membership", "/settings", "/tasks/abc"]) {
    assert.equal(shouldGateToOnboarding(path, {}), true, path);
  }
});

test("exempt: onboarding, terms and recovery are never hijacked", () => {
  for (const path of ["/onboarding", "/onboarding/extra", "/reset-password", "/forgot-password"]) {
    assert.equal(shouldGateToOnboarding(path, {}), false, path);
  }
  // An explicit recovery/onboarding destination in ?next= wins too.
  assert.equal(shouldGateToOnboarding("/signin", {}, "/reset-password"), false);
  assert.equal(shouldGateToOnboarding("/signin", {}, "/onboarding"), false);
  // The terms flow destination (/signup?acceptTerms=1) is exempted by
  // the middleware caller; a plain app destination is not.
  assert.equal(shouldGateToOnboarding("/signin", {}, "/today"), true);
});

test("completed users are never gated on any path", () => {
  const done = { onboarding_completed_at: AFTER_GATE };
  for (const path of ["/", "/signin", "/signup", "/today"]) {
    assert.equal(shouldGateToOnboarding(path, done), false, path);
  }
});

test("grandfather: welcomed before the gate = onboarded under the old flow", () => {
  const legacy = { welcome_sent_at: BEFORE_GATE };
  assert.equal(needsOnboarding(legacy, BEFORE_GATE), false);
  assert.equal(needsOnboardingFromClaims(legacy), false);
  assert.equal(shouldGateToOnboarding("/today", legacy), false);
});

test("QA repro: welcomed on deploy day before the cutoff still grandfathers", () => {
  const deployMorning = { welcome_sent_at: "2026-12-30T09:00:00.000Z" };
  assert.equal(needsOnboarding(deployMorning, "2026-12-30T09:00:00.000Z"), false);
});

test("post-gate abandoner resumes onboarding (welcome after cutoff, no stamp)", () => {
  const abandoner = { welcome_sent_at: AFTER_GATE };
  assert.equal(needsOnboarding(abandoner, AFTER_GATE), true);
  assert.equal(needsOnboardingFromClaims(abandoner), true);
  assert.equal(shouldGateToOnboarding("/", abandoner), true);
});

test("regression: pre-gate account that first arrives post-gate is NOT grandfathered", () => {
  // Created in November, never onboarded under the old flow; first
  // onboarding arrival (welcome) happens after the gate shipped, then
  // abandons. created_at < cutoff must not grandfather this user —
  // the earlier clause keyed on exactly that and skipped them forever.
  const lateArrival = { welcome_sent_at: AFTER_GATE };
  assert.equal(needsOnboarding(lateArrival, BEFORE_GATE), true);
  // And a pre-gate account with no welcome at all still onboards once.
  assert.equal(needsOnboarding({}, BEFORE_GATE), true);
});

test("gated app-route list agrees with lib/public-routes APP_ROUTES", () => {
  // public-routes is the source of truth; the gate keeps a local copy
  // for middleware. /onboarding is an app route but exempt from the
  // gate, so it is the one allowed difference.
  assert.deepEqual(
    [...ONBOARDING_GATED_APP_ROUTES].sort(),
    APP_ROUTES.filter((route) => route !== "/onboarding").sort(),
  );
});

// Source guards: the middleware wiring pure functions cannot prove.
const updateSession = readFileSync(new URL("./supabase/update-session.ts", import.meta.url), "utf8");
const signin = readFileSync(new URL("../app/signin/page.tsx", import.meta.url), "utf8");
const signup = readFileSync(new URL("../app/signup/page.tsx", import.meta.url), "utf8");

test("wiring: middleware gates entry paths and direct app routes", () => {
  assert.match(updateSession, /pathname === "\/" \|\| pathname === "\/signin" \|\| pathname === "\/signup"/);
  assert.match(updateSession, /shouldGateToOnboarding\(pathname, claimsMetadata, safeNext\)/);
  assert.match(updateSession, /isAppRoute\(pathname\) && shouldGateToOnboarding\(pathname, claimsMetadata\)/);
  // Terms acceptance still runs before onboarding on app routes.
  const termsIdx = updateSession.indexOf("hasRecordedAcceptance");
  const gateIdx = updateSession.lastIndexOf("shouldGateToOnboarding(pathname, claimsMetadata)");
  assert.ok(termsIdx > -1 && gateIdx > termsIdx);
});

test("wiring: signin routes through the gate; signup lands on onboarding", () => {
  assert.match(signin, /routeAfterAuth\(params\.next, data\.user\.user_metadata, data\.user\.created_at\)/);
  assert.match(signup, /"\/onboarding"/);
});
