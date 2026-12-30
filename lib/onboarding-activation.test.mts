import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  hasCompletedOnboarding, needsOnboarding, needsOnboardingFromClaims, routeAfterAuth,
} from "./onboarding-gate.ts";
import {
  LEGACY_DRAFT_KEY, applyFingerprint, applyMarkerKey, draftKey,
  mergeRestore, parseApplyMarker, parseDraft, parseDraftValue,
} from "./onboarding-draft.ts";

// Inventory item 12 regression tests (30 Dec 2026).

const NEW_USER = "2026-12-31T10:00:00.000Z"; // after gate cutoff
const OLD_USER = "2026-11-01T10:00:00.000Z"; // before gate cutoff
const DONE = { onboarding_completed_at: "2026-12-31T10:05:00.000Z" };
const WELCOMED = { welcome_sent_at: "2026-11-01T10:05:00.000Z" };

test("gate: new Google user (no stamps) is routed through onboarding", () => {
  assert.equal(needsOnboarding({}, NEW_USER), true);
  assert.equal(routeAfterAuth("/today", {}, NEW_USER), "/onboarding");
  assert.equal(routeAfterAuth("/calendar", {}, NEW_USER), "/onboarding");
});

test("gate: completed onboarding is never re-forced", () => {
  assert.equal(hasCompletedOnboarding(DONE), true);
  assert.equal(needsOnboarding(DONE, NEW_USER), false);
  assert.equal(routeAfterAuth("/today", DONE, NEW_USER), "/today");
  assert.equal(routeAfterAuth("/tasks", DONE, NEW_USER), "/tasks");
});

test("gate: pre-gate onboarded user (welcome sent, no stamp) passes", () => {
  assert.equal(needsOnboarding(WELCOMED, OLD_USER), false);
  assert.equal(routeAfterAuth("/today", WELCOMED, OLD_USER), "/today");
});

test("gate: pre-gate Google skipper (no welcome, no stamp) onboards once", () => {
  assert.equal(needsOnboarding({}, OLD_USER), true);
});

test("gate: post-gate abandoner resumes onboarding despite welcome", () => {
  assert.equal(needsOnboarding({ welcome_sent_at: NEW_USER }, NEW_USER), true);
});

test("gate: recovery/auth destinations are never hijacked", () => {
  for (const next of ["/reset-password", "/forgot-password", "/signup", "/signin", "/onboarding"]) {
    assert.equal(routeAfterAuth(next, {}, NEW_USER), next);
  }
});

test("gate: claims variant (signed-in /signup) only forces never-onboarded", () => {
  assert.equal(needsOnboardingFromClaims({}), true);
  assert.equal(needsOnboardingFromClaims(DONE), false);
  assert.equal(needsOnboardingFromClaims(WELCOMED), false);
  assert.equal(needsOnboardingFromClaims(undefined), true);
  assert.equal(hasCompletedOnboarding({ onboarding_completed_at: "not-a-date" }), false);
});

test("draft: key is bound to the user, legacy key is distinct", () => {
  assert.equal(draftKey("user-a"), `${LEGACY_DRAFT_KEY}:user-a`);
  assert.notEqual(draftKey("user-a"), draftKey("user-b"));
  assert.notEqual(applyMarkerKey("user-a"), applyMarkerKey("user-b"));
});

const NOW = Date.parse("2026-12-30T12:00:00.000Z");
const validDraft = JSON.stringify({
  step: 1, task: "History essay", hours: 4, deadline: "2027-01-05",
  deadlineTime: "17:00", strategy: "deadline", start: "07:00", end: "21:00",
  plan: "student", lunchEnabled: true, sleepStart: "23:00", sleepEnd: "07:00",
  weekIntent: "study-first", sessionMinutes: 45, savedAt: NOW - 60_000,
});

test("draft: valid draft round-trips", () => {
  const draft = parseDraft(validDraft, NOW);
  assert.equal(draft?.task, "History essay");
  assert.equal(draft?.hours, 4);
  assert.equal(draft?.step, 1);
  assert.equal(draft?.sessionMinutes, 45);
});

test("draft: cross-device metadata copy validates the same way", () => {
  assert.equal(parseDraftValue(JSON.parse(validDraft), NOW)?.task, "History essay");
  assert.equal(parseDraftValue("History essay", NOW), null);
  assert.equal(parseDraftValue(null, NOW), null);
});

test("draft: expired, corrupt, future and missing drafts are rejected", () => {
  assert.equal(parseDraft(null, NOW), null);
  assert.equal(parseDraft("{nope", NOW), null);
  assert.equal(parseDraft(JSON.stringify({ savedAt: NOW - 8 * 24 * 3600_000 }), NOW), null);
  assert.equal(parseDraft(JSON.stringify({ savedAt: NOW + 3600_000 }), NOW), null);
  assert.equal(parseDraft(JSON.stringify({ task: "x" }), NOW), null);
});

test("draft: hostile field values are sanitised to defaults", () => {
  const draft = parseDraft(JSON.stringify({
    step: 99, task: 42, hours: 10_000, deadline: "tomorrow", deadlineTime: "25:99",
    strategy: "yolo", start: "9am", plan: "enterprise", weekIntent: "chaos",
    sessionMinutes: 9999, savedAt: NOW,
  }), NOW);
  assert.equal(draft?.step, 0);
  assert.equal(draft?.task, "");
  assert.equal(draft?.hours, 40);
  assert.equal(draft?.deadline, "");
  assert.equal(draft?.deadlineTime, "17:00");
  assert.equal(draft?.strategy, "balanced");
  assert.equal(draft?.plan, "student");
  assert.equal(draft?.weekIntent, "work-study");
  assert.equal(draft?.sessionMinutes, 180);
});

test("draft: restore never overwrites edits made while it was in flight", () => {
  const initial = { step: 0, task: "", hours: 5, start: "09:00" };
  const current = { step: 0, task: "Typed during restore", hours: 5, start: "06:30" };
  const merged = mergeRestore(current, initial, { step: 1, task: "Draft task", hours: 4, start: "07:00" });
  assert.equal(merged.task, "Typed during restore");
  assert.equal(merged.start, "06:30");
  assert.equal(merged.hours, 4); // untouched field restores
  assert.equal(merged.step, 1);
});

test("draft: restore does not yank the user back a step they moved past", () => {
  const merged = mergeRestore({ step: 2 }, { step: 0 }, { step: 1 });
  assert.equal(merged.step, 2);
});

test("apply marker: same task in another tab is a duplicate, others are not", () => {
  const fp = applyFingerprint("History essay", 240, "2027-01-05T17:00:00.000Z");
  const marker = JSON.stringify({ fingerprint: fp, at: NOW - 1000 });
  assert.equal(parseApplyMarker(marker, fp, NOW), true);
  assert.equal(parseApplyMarker(marker, applyFingerprint("Other", 60), NOW), false);
  assert.equal(parseApplyMarker(null, fp, NOW), false);
  assert.equal(parseApplyMarker("{bad", fp, NOW), false);
  const stale = JSON.stringify({ fingerprint: fp, at: NOW - 8 * 24 * 3600_000 });
  assert.equal(parseApplyMarker(stale, fp, NOW), false);
});

// Source guards: the wiring that pure functions cannot prove.
const onboarding = readFileSync(new URL("../app/onboarding/page.tsx", import.meta.url), "utf8");
const confirm = readFileSync(new URL("../app/auth/confirm/route.ts", import.meta.url), "utf8");
const gate = readFileSync(new URL("../components/auth/AcceptTermsGate.tsx", import.meta.url), "utf8");
const signin = readFileSync(new URL("../app/signin/page.tsx", import.meta.url), "utf8");
const updateSession = readFileSync(new URL("../lib/supabase/update-session.ts", import.meta.url), "utf8");

test("wiring: draft save is gated on hydration and keyed by user", () => {
  assert.match(onboarding, /if \(!hydrated \|\| !userId \|\| finishedRef\.current\) return;/);
  assert.match(onboarding, /localStorage\.setItem\(draftKey\(ownerId\)/);
  assert.match(onboarding, /localStorage\.removeItem\(LEGACY_DRAFT_KEY\)/);
  assert.doesNotMatch(onboarding, /localStorage\.setItem\(LEGACY_DRAFT_KEY/);
});

test("wiring: finish stamps completion; completed users bounce off onboarding", () => {
  assert.match(onboarding, /\[ONBOARDING_COMPLETED_KEY\]: new Date\(\)\.toISOString\(\)/);
  assert.match(onboarding, /hasCompletedOnboarding\(metadata\)\) \{ router\.replace\("\/today"\)/);
});

test("wiring: every auth entry path routes through the onboarding gate", () => {
  assert.match(confirm, /routeAfterAuth\(next, user\.user_metadata, user\.created_at\)/);
  assert.match(gate, /routeAfterAuth\(next, data\.user\.user_metadata, data\.user\.created_at\)/);
  assert.match(signin, /routeAfterAuth\(params\.next, data\.user\.user_metadata, data\.user\.created_at\)/);
  assert.match(updateSession, /shouldGateToOnboarding\(pathname, claimsMetadata, safeNext\)/);
});
