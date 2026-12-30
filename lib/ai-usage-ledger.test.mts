import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { summarizeAiUsageRows } from "./analytics-server.ts";

// Bug (Aziz live test 30 Dec 2026): successful AI calls left Membership
// showing "300 of 300 left / 0 used today" because the billing status
// route read the per-instance quota counter store while the durable
// record lived in ai_usage_counters. These tests pin the durable read:
// the pure month/day summation the status route now uses, plus source
// guards that the route prefers the ledger and that the provider
// wrapper records allowance units exactly once per user action.

const NOW = new Date("2026-12-30T15:23:00Z");

test("ledger totals sum the current UTC month and today only", () => {
  const totals = summarizeAiUsageRows([
    { day: "2026-12-01", count: 10 },
    { day: "2026-12-29", count: 5 },
    { day: "2026-12-30", count: 3 }, // today: counts in both
    { day: "2026-11-30", count: 99 }, // last month: excluded
    { day: "2027-01-01", count: 77 }, // next month: excluded
  ], NOW);
  assert.equal(totals.monthUnits, 18);
  assert.equal(totals.dayUnits, 3);
});

test("ledger totals are zero (not null) when the user has no rows", () => {
  assert.deepEqual(summarizeAiUsageRows([], NOW), { monthUnits: 0, dayUnits: 0 });
});

test("billing status route reads the durable ledger before the counter store", () => {
  const route = readFileSync(new URL("../app/api/billing/status/route.ts", import.meta.url), "utf8");
  const ledgerAt = route.indexOf("readAiUsageTotals");
  const storeAt = route.indexOf("defaultAiCounterStore()");
  assert.ok(ledgerAt > -1, "status route must read ai_usage_counters totals");
  assert.ok(storeAt > ledgerAt, "counter store is only the fallback after the ledger read");
});

test("provider wrapper records allowance units once per call, not per billed attempt", () => {
  const provider = readFileSync(new URL("./ai-provider.ts", import.meta.url), "utf8");
  assert.match(provider, /usageUnitsRecorded \? 0 : \(options\.units \?\? 1\)/);
  // Tokens/cost still recorded per attempt (real spend), units are not.
  assert.match(provider, /let usageUnitsRecorded = false;/);
});
