import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Source guards for overnight-QA accessibility fixes (30 Dec 2026):
// most modals ignored Escape and were plain divs to assistive tech,
// while backdrop click already closed them. Every modal surface must
// keep the keyboard exit (useEscapeClose) and dialog semantics.

const MODALS = [
  "../components/aevia/PlanSuggestionsModal.tsx",
  "../components/aevia/DayRecoveryModal.tsx",
  "../components/calendar/CreateEventModal.tsx",
  "../components/calendar/CalendarPreferencesModal.tsx",
  "../components/calendar/CalendarImportModal.tsx",
  "../components/commitments/CreateCommitmentModal.tsx",
  "../components/tasks/CreateTaskModal.tsx",
  "../components/shell/DndProvider.tsx",
];

for (const path of MODALS) {
  test(`${path.split("/").pop()}: Escape closes and dialog semantics present`, () => {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /useEscapeClose\(/, "missing Escape-to-close");
    assert.match(source, /role="dialog"/, "missing role=dialog");
    assert.match(source, /aria-modal="true"/, "missing aria-modal");
  });
}

test("icon-only modal close buttons are labelled", () => {
  for (const path of [
    "../components/aevia/PlanSuggestionsModal.tsx",
    "../components/commitments/CreateCommitmentModal.tsx",
    "../components/tasks/CreateTaskModal.tsx",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /aria-label="Close"/, `${path} close button unlabelled`);
  }
});

test("useEscapeClose only listens while open and cleans up", () => {
  const hook = readFileSync(
    new URL("../components/ui/useEscapeClose.ts", import.meta.url),
    "utf8",
  );
  assert.match(hook, /if \(!open\) return;/);
  assert.match(hook, /event\.key === "Escape"/);
  assert.match(hook, /removeEventListener\("keydown", onKeyDown, true\)/);
});

// Lane F6 (items 21/22/23/25/29): shared dialog primitive, chips,
// consent placement, toast pause, search keyboard nav, month clip.
const { nextTrapIndex } = await import("../components/ui/useEscapeClose.ts");

test("focus trap wraps at both ends and pulls stray focus back in", () => {
  assert.equal(nextTrapIndex(3, 2, false), 0, "Tab on last wraps to first");
  assert.equal(nextTrapIndex(3, 0, true), 2, "Shift+Tab on first wraps to last");
  assert.equal(nextTrapIndex(3, 1, false), -1, "middle Tab passes through");
  assert.equal(nextTrapIndex(3, -1, false), 0, "focus outside dialog is pulled in");
  assert.equal(nextTrapIndex(3, -1, true), 2);
  assert.equal(nextTrapIndex(0, -1, false), -1, "no focusables: dialog itself holds focus");
});

const { inertAncestorsOf } = await import("../components/ui/useEscapeClose.ts");

test("nested dialog: inert ancestors are collected innermost-first for un-inerting", () => {
  type FakeNode = { inert: boolean; parentElement: FakeNode | null };
  const body: FakeNode = { inert: false, parentElement: null };
  const shell: FakeNode = { inert: true, parentElement: body };
  const panel: FakeNode = { inert: false, parentElement: shell };
  const wrapper: FakeNode = { inert: true, parentElement: panel };
  const dialog: FakeNode = { inert: false, parentElement: wrapper };
  // Both inert ancestors (not just the nearest) would make the nested
  // dialog unusable; non-inert ancestors are not touched.
  assert.deepEqual(inertAncestorsOf(dialog), [wrapper, shell]);
  assert.deepEqual(inertAncestorsOf(panel), [shell]);
  assert.deepEqual(inertAncestorsOf(body), []);
});

test("dialog primitive un-inerts a nested dialog's ancestor chain and restores per claim", () => {
  const hook = readFileSync(new URL("../components/ui/useEscapeClose.ts", import.meta.url), "utf8");
  assert.match(hook, /inertAncestorsOf\(dialog/, "activation must un-inert the dialog's own chain");
  assert.match(hook, /entry\.unInerted\.push\(el\)/);
  // On close, an ancestor is re-inerted only while another open dialog
  // still claims it as background — never unconditionally.
  assert.match(hook, /el\.inert = stack\.some\(\(e\) => e\.inerted\.some\(\(i\) => i\.el === el\)\)/);
});

test("dialog primitive traps, inerts background, restores focus, topmost Escape", () => {
  const hook = readFileSync(new URL("../components/ui/useEscapeClose.ts", import.meta.url), "utf8");
  assert.match(hook, /sibling\.inert = true/, "background must be inert");
  assert.match(hook, /wasInert/, "inert state must be restored, not blindly cleared");
  assert.match(hook, /restoreFocus\.focus/, "focus returns to the opener");
  assert.match(hook, /stack\[stack\.length - 1\] !== entry/, "only topmost dialog handles keys");
  assert.match(hook, /isAnyDialogOpen/, "⌘K suppression probe exported");
});

test("every aria-modal surface uses the shared dialog primitive", () => {
  for (const path of [
    ...MODALS,
    "../components/calendar/EventEditorModal.tsx",
    "../components/calendar/WeeklyCalendar.tsx",
    "../components/today/FocusArtifact.tsx",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(source, /useEscapeClose\(/, `${path} not on dialog primitive`);
    assert.match(source, /aria-modal="true"/, `${path} missing aria-modal`);
  }
});

test("chips expose aria-pressed and Field is fieldset/legend, never label", () => {
  const chip = readFileSync(new URL("../components/ui/Chip.tsx", import.meta.url), "utf8");
  assert.match(chip, /aria-pressed=\{selected\}/);
  assert.match(chip, /<fieldset/);
  assert.match(chip, /<legend/);
  assert.doesNotMatch(chip, /<label/, "label-wrapped chip groups silently change values");
  for (const path of [
    "../components/tasks/CreateTaskModal.tsx",
    "../components/calendar/CreateEventModal.tsx",
    "../components/calendar/CalendarPreferencesModal.tsx",
    "../components/commitments/CreateCommitmentModal.tsx",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.doesNotMatch(source, /chip cursor-pointer/, `${path} still has colour-only chips`);
    assert.match(source, /<Chip /, `${path} must use shared Chip`);
  }
});

test("consent banner docks above mobile nav with safe-area, non-modal", () => {
  const source = readFileSync(new URL("../components/privacy/AnalyticsConsent.tsx", import.meta.url), "utf8");
  assert.match(source, /safe-area-inset-bottom/);
  assert.match(source, /role="region"/);
  assert.doesNotMatch(source, /role="dialog"/, "non-modal banner must not claim dialog");
  assert.match(source, /task_completed/, "task emitter wired");
  assert.match(source, /focus_session_completed/, "focus emitter wired");
});

test("toast Undo timer pauses on hover and focus", () => {
  const source = readFileSync(new URL("../components/ui/Toast.tsx", import.meta.url), "utf8");
  assert.match(source, /onMouseEnter=\{\(\) => setPaused\(true\)\}/);
  assert.match(source, /onFocus=\{\(\) => setPaused\(true\)\}/);
  assert.match(source, /12000/, "action toasts get longer than 8s");
});

test("search is a keyboard-navigable combobox and ⌘K stands down under modals", () => {
  const search = readFileSync(new URL("../components/shell/SidebarSearch.tsx", import.meta.url), "utf8");
  assert.match(search, /role="combobox"/);
  assert.match(search, /aria-activedescendant/);
  assert.match(search, /ArrowDown/);
  assert.match(search, /isAnyDialogOpen\(\)/, "⌘K must not steal focus under a modal");
  const sidebar = readFileSync(new URL("../components/shell/Sidebar.tsx", import.meta.url), "utf8");
  assert.match(sidebar, /isAnyDialogOpen\(\)/);
  assert.match(sidebar, /pointer: fine/, "Library autofocus must not hijack touch keyboards");
});

test("month calendar scrolls instead of clipping the weekend", () => {
  const source = readFileSync(new URL("../components/calendar/MonthCalendarGrid.tsx", import.meta.url), "utf8");
  assert.match(source, /overflow-x-auto/);
  assert.doesNotMatch(source, /overflow-hidden shadow-\[var\(--calendar-shadow\)\]/);
  assert.doesNotMatch(source, /slice\(0, 4\)/, "events beyond 4 must stay reachable");
});
