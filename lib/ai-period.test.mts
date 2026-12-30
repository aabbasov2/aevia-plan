import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { resolvePeriod } from "./ai-period.ts";

// Schema hygiene (Aziz approved 30 Dec 2026, "Fix the schema field,
// ship Luna in this batch"): the Luna eval's one invariant failure was
// interpret-command returning period "this_week" with empty
// rangeStart/rangeEnd. Those fields sat in the model's output schema
// even though the server always resolved the range itself. They are
// removed from the model-facing schema; resolvePeriod (lib/ai-period)
// is the single source of every range the route returns.

const WED = "2026-12-30"; // Wednesday, Europe/Tallinn local date

test("this_week resolves to the containing Monday–Sunday", () => {
  assert.deepEqual(resolvePeriod("this_week", WED, "plan_week"), { start: "2026-12-28", end: "2027-01-03" });
});

test("this_week is stable on the Monday and Sunday boundaries", () => {
  assert.deepEqual(resolvePeriod("this_week", "2026-12-28", "plan_week"), { start: "2026-12-28", end: "2027-01-03" });
  assert.deepEqual(resolvePeriod("this_week", "2027-01-03", "plan_week"), { start: "2026-12-28", end: "2027-01-03" });
});

test("next_week resolves to the following Monday–Sunday", () => {
  assert.deepEqual(resolvePeriod("next_week", WED, "plan_week"), { start: "2027-01-04", end: "2027-01-10" });
  assert.deepEqual(resolvePeriod("next_week", "2027-01-03", "plan_week"), { start: "2027-01-04", end: "2027-01-10" });
});

test("today and tomorrow resolve to single days, rolling over the year", () => {
  assert.deepEqual(resolvePeriod("today", WED, "summarize"), { start: WED, end: WED });
  assert.deepEqual(resolvePeriod("tomorrow", WED, "summarize"), { start: "2026-12-31", end: "2026-12-31" });
  assert.deepEqual(resolvePeriod("tomorrow", "2026-12-31", "summarize"), { start: "2027-01-01", end: "2027-01-01" });
});

test("this_month and next_month resolve to calendar months", () => {
  assert.deepEqual(resolvePeriod("this_month", WED, "summarize"), { start: "2026-12-01", end: "2026-12-31" });
  assert.deepEqual(resolvePeriod("next_month", WED, "summarize"), { start: "2027-01-01", end: "2027-01-31" });
  // Leap-year February.
  assert.deepEqual(resolvePeriod("this_month", "2028-02-15", "summarize"), { start: "2028-02-01", end: "2028-02-29" });
});

test("unspecified defaults by intent: read intents get today, planning gets this week", () => {
  for (const intent of ["summarize", "risks", "availability"]) {
    assert.deepEqual(resolvePeriod("unspecified", WED, intent), { start: WED, end: WED }, intent);
  }
  assert.deepEqual(resolvePeriod("unspecified", WED, "plan_week"), { start: "2026-12-28", end: "2027-01-03" });
  assert.deepEqual(resolvePeriod("unspecified", WED, "clear_schedule"), { start: "2026-12-28", end: "2027-01-03" });
});

test("unresolvable periods return null — the model can no longer supply a custom range", () => {
  assert.equal(resolvePeriod("custom", WED, "plan_week"), null);
  assert.equal(resolvePeriod("next_year", WED, "plan_week"), null);
  assert.equal(resolvePeriod("", WED, "plan_week"), null);
});

const route = readFileSync(new URL("../app/api/ai/interpret-command/route.ts", import.meta.url), "utf8");

test("interpret-command schema no longer asks the model for rangeStart/rangeEnd", () => {
  const schemaBlock = route.slice(route.indexOf("const responseSchema"), route.indexOf("as const;", route.indexOf("const responseSchema")));
  assert.ok(!schemaBlock.includes("rangeStart"), "responseSchema must not declare rangeStart");
  assert.ok(!schemaBlock.includes("rangeEnd"), "responseSchema must not declare rangeEnd");
  assert.ok(!schemaBlock.includes('"custom"'), "period enum must not offer custom — the model cannot back it with dates anymore");
});

test("interpret-command prompt tells the model the app resolves the period", () => {
  assert.match(route, /select a period enum only — never return calendar dates for the range/);
  assert.doesNotMatch(route, /into rangeStart\/rangeEnd/);
});

test("interpret-command resolves periods server-side via lib/ai-period", () => {
  assert.match(route, /import \{ resolvePeriod \} from "@\/lib\/ai-period";/);
  assert.match(route, /resolvePeriod\(parsed\.period, today, parsed\.intent\)/);
  assert.doesNotMatch(route, /parsed\.rangeStart|parsed\.rangeEnd/);
});
