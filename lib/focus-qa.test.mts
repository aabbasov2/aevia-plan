import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Source guards for overnight-QA Focus fixes (30 Dec 2026). The route
// itself needs Next/Supabase mocks, so these pin the exact regressions:
// reasoning tokens starving a 100-token cap, empty step burning quota,
// and the mobile immersive overlay having no visible exit.

const route = readFileSync(new URL("../app/api/ai/focus-step/route.ts", import.meta.url), "utf8");
const overlay = readFileSync(new URL("../components/today/FocusExperienceOverlay.tsx", import.meta.url), "utf8");

test("focus-step: low reasoning effort with headroom above the visible slice", () => {
  assert.match(route, /reasoningEffort: "low"/);
  const cap = Number(route.match(/maxOutputTokens: (\d+)/)?.[1]);
  assert.ok(cap >= 300, `maxOutputTokens ${cap} too small for reasoning + answer`);
});

test("focus-step: empty model output falls through and refunds quota", () => {
  assert.match(route, /validateText: isUsableFocusStep/);
  assert.match(route, /if \(!isUsableFocusStep\(step\)\) \{ await reservation\.refund\(\);/);
});

test("focus overlay: exit is visible and tappable on mobile", () => {
  assert.doesNotMatch(overlay, /hidden pt-1 sm:block/);
  assert.match(overlay, /min-h-11[^"]*">\s*<Minimize2 size=\{13\}\/> Exit focus/);
});
