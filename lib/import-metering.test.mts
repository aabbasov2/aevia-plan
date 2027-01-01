import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_VISION_WEIGHT,
  IMPORT_FAIR_USE_CAPS,
  importSemesterWindow,
  reserveAiCall,
  reserveImportCall,
} from "./ai-quota.ts";
import { createMemoryCounterStore, type CounterStore } from "./shared-rate-limit.ts";

const CREATED = "2026-09-01T09:00:00Z";
const NOW = new Date("2027-01-15T10:00:00Z"); // window 0 (Sep 2026 - Mar 2027)

function reserveImport(store: CounterStore, overrides: Record<string, unknown> = {}) {
  return reserveImportCall({
    userId: "user-1",
    plan: "free",
    accountCreatedAt: CREATED,
    now: NOW,
    store,
    ...overrides,
  } as Parameters<typeof reserveImportCall>[0]);
}

test("semester windows roll every 6 months from account creation", () => {
  const w0 = importSemesterWindow(CREATED, new Date("2026-09-01T09:00:00Z"));
  assert.equal(w0.index, 0);
  assert.equal(w0.start.toISOString(), "2026-09-01T09:00:00.000Z");
  assert.equal(w0.end.toISOString(), "2027-03-01T09:00:00.000Z");
  const w1 = importSemesterWindow(CREATED, new Date("2027-03-01T09:00:00Z"));
  assert.equal(w1.index, 1);
  const w2 = importSemesterWindow(CREATED, new Date("2027-10-15T00:00:00Z"));
  assert.equal(w2.index, 2);
  // Missing/garbage anchor degrades to a window starting now, never a crash.
  const fallback = importSemesterWindow(undefined, NOW);
  assert.equal(fallback.index, 0);
  assert.equal(importSemesterWindow("not-a-date", NOW).index, 0);
});

test("fair-use caps are the settled numbers (Free 25 / Student 75 / Plus 100)", () => {
  assert.deepEqual(IMPORT_FAIR_USE_CAPS, { free: 25, student: 75, plus: 100 });
});

test("in-bucket imports draw zero AI credits and zero ledger units", async () => {
  const store = createMemoryCounterStore(() => NOW.getTime());
  const reservation = await reserveImport(store);
  assert.equal(reservation.allowed, true);
  if (!reservation.allowed) return;
  assert.equal(reservation.bucket, "fair-use");
  assert.equal(reservation.ledgerUnits, 0);
  assert.equal(reservation.importsUsed, 1);
  // The AI allowance is untouched: all 15 Free credits still remain.
  assert.equal(reservation.remaining, 15);
  const credit = await reserveAiCall({ userId: "user-1", plan: "free", now: NOW, store });
  assert.equal(credit.allowed, true);
  if (credit.allowed) assert.equal(credit.remaining, 14); // only THIS call drew
});

test("the 26th Free import falls back to AI credits at vision weight", async () => {
  const store = createMemoryCounterStore(() => NOW.getTime());
  for (let i = 0; i < 25; i += 1) {
    const result = await reserveImport(store);
    assert.equal(result.allowed, true, `import ${i + 1}`);
    if (result.allowed) assert.equal(result.bucket, "fair-use");
  }
  const overage = await reserveImport(store);
  assert.equal(overage.allowed, true);
  if (!overage.allowed) return;
  assert.equal(overage.bucket, "ai-credits");
  assert.equal(overage.ledgerUnits, AI_VISION_WEIGHT);
  // 15 - 3 = 12 credits remain after the overage import.
  assert.equal(overage.remaining, 12);
});

test("refund returns the import slot to the fair-use bucket", async () => {
  const store = createMemoryCounterStore(() => NOW.getTime());
  for (let i = 0; i < 25; i += 1) await reserveImport(store);
  const extra = await reserveImport(store);
  assert.equal(extra.allowed, true);
  if (!extra.allowed) return;
  assert.equal(extra.bucket, "ai-credits");
  // Refund the FIRST in-bucket import: a slot frees up.
  // (Reserve a fresh one and refund it, then the next import is in-bucket again
  // only if the count dropped — use a dedicated store for the direct check.)
  const store2 = createMemoryCounterStore(() => NOW.getTime());
  const first = await reserveImport(store2);
  assert.equal(first.allowed, true);
  if (!first.allowed) return;
  await first.refund();
  const second = await reserveImport(store2);
  assert.equal(second.allowed, true);
  if (second.allowed) {
    assert.equal(second.bucket, "fair-use");
    assert.equal(second.importsUsed, 1); // slot was given back, not double-counted
  }
});

test("overage imports are blocked when AI credits run out", async () => {
  const store = createMemoryCounterStore(() => NOW.getTime());
  for (let i = 0; i < 25; i += 1) await reserveImport(store);
  // Burn the Free monthly allowance with normal calls (5/day sub-cap: use
  // vision-weight overage imports across days is complex; direct calls with
  // advancing days is clearer).
  let day = 15;
  for (let i = 0; i < 5; i += 1) {
    const result = await reserveImport(store, { now: new Date(Date.UTC(2027, 0, day, 10)) });
    assert.equal(result.allowed, true, `overage import day ${day}`);
    day += 1;
  }
  // 5 overage imports x weight 3 = 15 credits = the whole Free month.
  const blocked = await reserveImport(store, { now: new Date(Date.UTC(2027, 0, day, 10)) });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.status, 429);
});

test("student and plus buckets are sized above free", async () => {
  const store = createMemoryCounterStore(() => NOW.getTime());
  const student = await reserveImport(store, { plan: "student" });
  assert.equal(student.allowed, true);
  if (student.allowed) assert.equal(student.importsCap, 75);
  const plus = await reserveImport(store, { plan: "plus", userId: "user-2" });
  assert.equal(plus.allowed, true);
  if (plus.allowed) assert.equal(plus.importsCap, 100);
});
