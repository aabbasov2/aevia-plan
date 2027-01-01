import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Source guards for the Phase-1 screenshot-import confirm flow (30 Dec
// 2026): approve-before-apply, per-field confidence flags, excluded
// banners surfaced, and whole-batch undo through the standard delete
// paths. The modal needs a browser store, so these pin the wiring the
// same way lib/ai-qa.test.mts pins the AI routes.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const modal = read("./CalendarImportModal.tsx");
const overlay = read("./ImportWeekOverlay.tsx");
const weeklyCalendar = read("./WeeklyCalendar.tsx");
const route = read("../../app/api/ai/import-calendar/route.ts");

test("no writes before approve: onImport fires only inside commitImport", () => {
  const calls = modal.match(/onImport\(/g) ?? [];
  assert.equal(calls.length, 1, `expected exactly one onImport call, found ${calls.length}`);
  const commitAt = modal.indexOf("function commitImport");
  assert.ok(commitAt > 0 && modal.indexOf("onImport(") > commitAt, "the single onImport call must live in commitImport");
  const analyzeStart = modal.indexOf("async function analyzeScreenshot");
  const analyzeEnd = modal.indexOf("function updateItem");
  const analyzeBody = modal.slice(analyzeStart, analyzeEnd);
  assert.ok(!analyzeBody.includes("onImport"), "the parse step must not write anything");
  assert.ok(!modal.includes("addEvents"), "the modal never writes to the store directly");
});

test("approved screenshot + syllabus imports are tagged as one undoable batch", () => {
  assert.match(modal, /createImportBatchId\(\)/);
  assert.match(modal, /importSource: sourceKind === "syllabus" \? SYLLABUS_IMPORT_SOURCE : ROTA_PHOTO_IMPORT_SOURCE, importBatchId: batchId/);
  assert.match(modal, /sourceKind === "screenshot" \|\| sourceKind === "syllabus" \? createImportBatchId\(\) : ""/);
});

test("success step offers whole-batch undo; calendar wires it to the standard delete paths", () => {
  assert.match(modal, /onUndoImport\(lastBatchId\)/);
  assert.match(modal, /Undo this import/);
  assert.match(weeklyCalendar, /buildImportUndoPlan\(events, batchId\)/);
  assert.match(weeklyCalendar, /deleteEvents\(plan\.eventIds\)/);
  assert.match(weeklyCalendar, /removeTask\(taskId\)/);
});

test("route returns excluded items on both the success and no-events paths", () => {
  assert.match(route, /normalizeImportExcluded/);
  assert.match(route, /NextResponse\.json\(\{ events, excluded \}\)/);
  assert.match(route, /excluded \}, \{ status: 422 \}\)/);
  assert.match(modal, /Skipped items/);
  assert.match(modal, /setExcluded\(skipped\)/);
});

test("per-field confidence: route asks for it, confirm UI flags it with a gold seam", () => {
  assert.match(route, /fieldConfidence \(object with title, date, start, duration/);
  assert.match(route, /excluded array/);
  assert.match(modal, /fieldConfidence/);
  assert.match(modal, /ring-1 ring-\[var\(--gold\)\]/);
  assert.match(modal, /Low confidence — check the title/);
  assert.match(modal, /Low confidence — check the start time/);
  assert.match(modal, /Reader note: \{item\.note\}/);
});

test("confirm screen overlays candidates on the target week", () => {
  assert.match(modal, /<ImportWeekOverlay candidates=\{items\} existing=\{events\} \/>/);
  assert.match(overlay, /From this screenshot/);
  assert.match(overlay, /Already on your calendar/);
});

test("rows can be dropped and added in the confirm step (screenshot flow)", () => {
  assert.match(modal, /function removeItem\(id: string\)/);
  assert.match(modal, /function addItem\(\)/);
  assert.match(modal, /Add an event the reader missed/);
});

test("import metering follows the fair-use bucket model (§8), refunds intact", () => {
  // Settled 1 Jan 2027: imports reserve through reserveImportCall —
  // fair-use bucket first (weight 0), AI credits only past the cap.
  assert.match(route, /reserveImportCall\(\{/);
  assert.match(route, /units: reservation\.ledgerUnits/);
  const refunds = route.match(/await reservation\.refund\(\)/g)?.length ?? 0;
  assert.ok(refunds >= 4, `import-calendar refunds: ${refunds}`);
});
