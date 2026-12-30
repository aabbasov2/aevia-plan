import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Wave-3 lane D source guards: Focus overlay cross-tab teardown and the
// TodayCommandPanel start guard. The behaviours themselves need two
// real tabs (browser QA); these guards pin the code shapes that the
// wave-2 QA repros broke.

const overlay = readFileSync(
  new URL("../components/today/FocusExperienceOverlay.tsx", import.meta.url),
  "utf8",
);
const panel = readFileSync(
  new URL("../components/aevia/TodayCommandPanel.tsx", import.meta.url),
  "utf8",
);

test("overlay: storage writes carrying a different/absent session are not adopted over a live one", () => {
  assert.match(overlay, /peekPersistedFocusSession\(event\.newValue\)/);
  assert.match(overlay, /incoming\.id !== local\.id\) return;/);
  assert.match(overlay, /stored\.id !== local\.id\) return;/);
});

test("overlay: adopted rehydrate restores focusModeOpen for a still-live session", () => {
  assert.match(overlay, /rehydratePreservingFocus/);
  assert.match(overlay, /after\.focusSession\?\.id === liveBefore\.id/);
  assert.match(overlay, /after\.setFocusModeOpen\(true\)/);
});

test("overlay: peek handles the account envelope and legacy payloads", () => {
  // The envelope unwrapping lives in the shared helper (lib/focus-time.ts),
  // which the overlay imports — pin it there, not in the overlay source.
  const focusTime = readFileSync(new URL("./focus-time.ts", import.meta.url), "utf8");
  assert.match(focusTime, /__aeviaOwner/);
  assert.match(focusTime, /value: string/);
  assert.match(overlay, /peekStoredFocusSession/);
  assert.match(overlay, /peekPersistedFocusSession/);
});

test("peek behaviour: envelope, legacy and garbage payloads", async () => {
  const { peekPersistedFocusSession } = await import("./focus-time.ts");
  const inner = JSON.stringify({
    state: { focusSession: { id: "sess-1", status: "running" } },
    version: 0,
  });
  // Account envelope: {__aeviaOwner, value} wrapping the zustand JSON.
  assert.deepEqual(
    peekPersistedFocusSession(JSON.stringify({ __aeviaOwner: "user-1", value: inner })),
    { id: "sess-1", status: "running" },
  );
  // Legacy unwrapped payload.
  assert.deepEqual(peekPersistedFocusSession(inner), { id: "sess-1", status: "running" });
  // Fail safe on anything else.
  assert.equal(peekPersistedFocusSession(null), null);
  assert.equal(peekPersistedFocusSession("not json"), null);
  assert.equal(peekPersistedFocusSession(JSON.stringify({ state: {} })), null);
  assert.equal(
    peekPersistedFocusSession(JSON.stringify({ state: { focusSession: { id: 7 } } })),
    null,
  );
});

test("command panel: start re-checks the live-session guard INSIDE the shared Web Lock", () => {
  assert.match(panel, /navigator\.locks/);
  assert.match(panel, /"aevia-focus-session-start"/);
  // Rehydrate + live check happen in attemptStart, which is only
  // invoked inside the lock callback (or the no-locks fallback).
  assert.match(panel, /const attemptStart = async/);
  assert.match(panel, /useStore\.persist\.rehydrate\(\)/);
  assert.match(panel, /live\.status === "running" \|\| live\.status === "paused"\)\) return false;/);
  assert.match(panel, /started = await attemptStart\(\);/);
  // The old unguarded direct call must not come back.
  assert.doesNotMatch(panel, /if \(startFocusSession\(taskId, durationMinutes\)\)/);
});
