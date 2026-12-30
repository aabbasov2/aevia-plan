import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { logFocusTimeToTasks, type FocusSession } from "./focus-time.ts";

// Focus overlay layout + helpfulness fixes (Aziz screenshot and audit,
// 30 Dec 2026). Layout is pinned with source guards in the style of
// focus-qa.test.mts; the task time-logging helper is unit-tested as a
// pure function.

const overlay = readFileSync(new URL("../components/today/FocusExperienceOverlay.tsx", import.meta.url), "utf8");
const landscape = readFileSync(new URL("../components/today/FocusLandscape.tsx", import.meta.url), "utf8");
const widget = readFileSync(new URL("../components/today/FocusWidget.tsx", import.meta.url), "utf8");
const store = readFileSync(new URL("./store.ts", import.meta.url), "utf8");
const todayTasks = readFileSync(new URL("../components/today/TodayTasksPanel.tsx", import.meta.url), "utf8");
const thoughtsPage = readFileSync(new URL("../app/thoughts/page.tsx", import.meta.url), "utf8");

test("overlay: Next card cannot overflow the mobile viewport", () => {
  assert.doesNotMatch(overlay, /w-\[min\(80vw,330px\)\]/);
  assert.match(overlay, /col-span-2[^"]*max-w-\[330px\][^"]*justify-self-end/);
  assert.match(overlay, /sm:col-span-1 sm:col-start-2/);
});

test("overlay: content clears the browser chrome via safe-area padding", () => {
  assert.match(overlay, /pb-\[max\(0\.75rem,env\(safe-area-inset-bottom\)\)\]/);
  assert.match(overlay, /sm:pb-\[max\(1\.25rem,env\(safe-area-inset-bottom\)\)\]/);
});

test("landscape: art is a full-bleed scene with gradient blends, not a bottom plate", () => {
  assert.match(landscape, /object-cover/);
  assert.match(landscape, /bg-gradient-to-b/);
  assert.match(landscape, /bg-gradient-to-t/);
  assert.doesNotMatch(landscape, /bottom-\[-2vh\]/);
  assert.doesNotMatch(landscape, /maskImage/);
});

test("widget: no forced 78vh min-height fighting the overlay centering", () => {
  assert.doesNotMatch(widget, /min-h-\[min\(78vh,820px\)\]/);
});

test("widget: timer ring track is refined but visible, with a legibility disc", () => {
  assert.match(widget, /strokeOpacity="\.34" strokeWidth="2\.2"/);
  assert.match(widget, /radial-gradient\(circle,rgba\(11,11,13,0\.5\)/);
});

test("widget: post-session recap names the minutes and the task", () => {
  assert.match(widget, /const recapLine = /);
  assert.match(widget, /You focused \$\{recapMinutesLabel\}/);
  assert.match(widget, /\{recapLine\}/);
});

const finishedSession = (patch: Partial<FocusSession> = {}): FocusSession => ({
  id: "s1",
  kind: "focus",
  taskId: "task-1",
  taskTitle: "Complete essay",
  durationMinutes: 25,
  startedAt: 1_000,
  status: "completed",
  targetEndAt: null,
  lastResumedAt: null,
  remainingMs: 0,
  focusedMs: 1_500_000,
  endedAt: 1_501_000,
  ...patch,
});

test("task logging: a finished focus session adds its time to its task only", () => {
  const tasks = [{ id: "task-1", focusedMs: 600_000 }, { id: "task-2" }];
  const next = logFocusTimeToTasks(tasks, finishedSession());
  assert.equal(next[0].focusedMs, 2_100_000);
  assert.equal(next[1].focusedMs, undefined);
  assert.notEqual(next, tasks);
  assert.equal(tasks[0].focusedMs, 600_000, "input array is not mutated");
});

test("task logging: break, taskless, zero-time and orphan sessions are no-ops", () => {
  const tasks = [{ id: "task-1", focusedMs: 0 }];
  assert.equal(logFocusTimeToTasks(tasks, finishedSession({ kind: "break" })), tasks);
  assert.equal(logFocusTimeToTasks(tasks, finishedSession({ taskId: undefined })), tasks);
  assert.equal(logFocusTimeToTasks(tasks, finishedSession({ focusedMs: 0 })), tasks);
  assert.equal(logFocusTimeToTasks(tasks, finishedSession({ taskId: "gone" })), tasks);
});

test("store: every completion/end transition logs time to the task", () => {
  const completions = store.match(/logFocusTimeToTasks\(state\.tasks, completed\)/g) ?? [];
  const endings = store.match(/logFocusTimeToTasks\(state\.tasks, ended\)/g) ?? [];
  assert.ok(completions.length >= 4, `expected >=4 completion sites, got ${completions.length}`);
  assert.ok(endings.length >= 1, `expected >=1 end site, got ${endings.length}`);
});

test("today tasks: logged focus time is visible in the task meta line", () => {
  assert.match(todayTasks, /focusedSuffix/);
  assert.match(todayTasks, /m focused/);
});

test("capture loop: thoughts captured in focus surface on the Thoughts page", () => {
  assert.match(store, /captureDistraction: \(text, category = "thought"\)/);
  assert.match(store, /sessionId = session\?\.kind === "focus" \? session\.id : undefined/);
  assert.match(thoughtsPage, /state\.capturedDistractions/);
  assert.match(thoughtsPage, /convertDistractionToTask/);
});

// Discoverability fix (Aziz, 30 Dec 2026, live Focus session: "Where is
// capture thought"). The capture function always worked; its only entry
// points in the immersive view were a low-contrast text row below the
// controls with a help-style icon, plus keyboard shortcuts that do not
// exist on iPhone. These guards pin a real, labelled button inside the
// active-session controls and one consistent name everywhere.

const immersiveView = widget.slice(widget.indexOf("if (immersive)"), widget.indexOf("\n  return ("));

test("widget: immersive active controls carry a real Capture thought button", () => {
  const controls = immersiveView.slice(immersiveView.indexOf("flex flex-wrap items-center justify-center gap-3"), immersiveView.indexOf("Complete session"));
  assert.match(controls, /End session/, "slice covers the Pause/End controls block");
  assert.match(controls, /<PencilLine size=\{15\}\/> Capture thought/);
  assert.match(controls, /min-h-11/, "capture button keeps a >=44px touch target");
  assert.match(controls, /setCaptureOpen\(true\)/, "capture button opens the existing capture form");
});

test("widget: capture keeps one name — Capture thought — in every variant", () => {
  assert.doesNotMatch(widget, /Capture a distraction/);
  const labels = widget.match(/Capture thought/g) ?? [];
  assert.ok(labels.length >= 4, `expected the unified label across panel variants and forms, got ${labels.length}`);
});

test("widget: no CircleHelp as the capture icon in the immersive view", () => {
  assert.doesNotMatch(immersiveView, /CircleHelp/);
  // The low-key bottom row and its keyboard shortcut stay available.
  assert.match(immersiveView, /Got a distracting thought\?/);
  assert.match(immersiveView, /aria-keyshortcuts="Control\+J Meta\+J"/);
});
