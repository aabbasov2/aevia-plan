import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { expiryDelayMs, isExpired, type FocusSession } from "./focus-time.ts";

// Inventory item 15 regression tests (30 Dec 2026).

const NOW = Date.parse("2026-12-30T12:00:00.000Z");
const session = (patch: Partial<FocusSession>): FocusSession => ({
  id: "s1", kind: "focus", durationMinutes: 25, startedAt: NOW - 600_000,
  status: "running", targetEndAt: NOW + 900_000, lastResumedAt: NOW - 600_000,
  remainingMs: null, focusedMs: 0, ...patch,
});

test("expiry: running session expires at its deadline, not on a widget tick", () => {
  assert.equal(expiryDelayMs(session({}), NOW), 900_000);
  assert.equal(isExpired(session({}), NOW), false);
  assert.equal(expiryDelayMs(session({ targetEndAt: NOW - 1 }), NOW), 0);
  assert.equal(isExpired(session({ targetEndAt: NOW - 1 }), NOW), true);
});

test("expiry: paused/completed/ended/absent sessions never expire", () => {
  for (const status of ["paused", "completed", "ended"] as const) {
    assert.equal(expiryDelayMs(session({ status, targetEndAt: NOW - 1 }), NOW), null);
    assert.equal(isExpired(session({ status, targetEndAt: NOW - 1 }), NOW), false);
  }
  assert.equal(expiryDelayMs(null, NOW), null);
});

const overlay = readFileSync(new URL("../components/today/FocusExperienceOverlay.tsx", import.meta.url), "utf8");
const widget = readFileSync(new URL("../components/today/FocusWidget.tsx", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../supabase/migrations/202612300004_focus_artifact_persistence.sql", import.meta.url),
  "utf8",
);

test("watcher: overlay (AppShell-mounted) completes at the deadline", () => {
  assert.match(overlay, /const delay = expiryDelayMs\(session\);/);
  assert.match(overlay, /window\.setTimeout\(\(\) => completeFocus\(\), delay\)/);
  assert.match(overlay, /visibilitychange/);
});

test("cross-tab: overlay rehydrates on storage change; start re-reads first", () => {
  assert.match(overlay, /addEventListener\("storage", syncFromAnotherTab\)/);
  assert.match(widget, /await Promise\.resolve\(useStore\.persist\.rehydrate\(\)\)/);
  assert.match(widget, /live\.status === "running" \|\| live\.status === "paused"/);
});

test("overlay trap: persisted open with no live session closes on hydration", () => {
  assert.match(overlay, /onFinishHydration\(closeIfStale\)/);
  assert.match(overlay, /state\.focusModeOpen && !live/);
});

test("overlay dialog: role, aria-modal, focus trap and restore", () => {
  assert.match(overlay, /role="dialog"/);
  assert.match(overlay, /aria-modal="true"/);
  assert.match(overlay, /exitRef\.current\?\.focus\(\)/);
  assert.match(overlay, /previouslyFocused\?\.focus\?\.\(\)/);
});

test("immersive controls: start/continue/break exist without leaving Focus", () => {
  assert.match(widget, /Continue focusing/);
  assert.match(widget, /5-minute break/);
  assert.doesNotMatch(widget, /Choose a duration in the Focus panel/);
});

test("world persistence: save and load RPCs round-trip focusArtifact", () => {
  const occurrences = migration.match(/'focusArtifact',case when/g) ?? [];
  assert.equal(occurrences.length, 2); // one in save prefs, one in load state
  assert.match(migration, /in \('arc','skyline','terrain','orbit'\)/);
});

test("merge: rehydrate preserves an open overlay only for a still-live session", () => {
  const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
  // The persisted merge must not force focusModeOpen:false on every
  // rehydrate (that raced the overlay restore and closed Focus on any
  // other consumer's rehydrate), nor reopen it on a fresh load: it is
  // preserved only when already open AND the merged session is live.
  assert.match(store, /focusModeOpen: Boolean\(\s+currentState\.focusModeOpen &&\s+migratedSession &&\s+\(migratedSession\.status === "running" \|\| migratedSession\.status === "paused"\),?\s+\)/);
  assert.doesNotMatch(store, /focusModeOpen: false,\n    deletedGoogleEventIds/);
});
