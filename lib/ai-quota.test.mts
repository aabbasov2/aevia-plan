import assert from "node:assert/strict";
import test from "node:test";
import {
  AI_VISION_WEIGHT, reserveAiCall, reserveAnonAiAttempt, scopedAiIdempotencyKey,
} from "./ai-quota.ts";
import { createMemoryCounterStore, type CounterStore } from "./shared-rate-limit.ts";

const DAY1 = new Date("2026-12-27T10:00:00Z");

function reserve(store: CounterStore, overrides: Record<string, unknown> = {}) {
  return reserveAiCall({
    userId: "user-1",
    plan: "free",
    now: DAY1,
    store,
    ...overrides,
  } as Parameters<typeof reserveAiCall>[0]);
}

test("free daily sub-cap blocks the 6th call with spec-shaped 429", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  for (let i = 0; i < 5; i += 1) {
    assert.equal((await reserve(store)).allowed, true);
  }
  const blocked = await reserve(store);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.cap, 5);
    assert.equal(blocked.body.remaining, 0);
    assert.equal(blocked.body.scope, "day");
    assert.equal(blocked.body.resetAt, "2026-12-28T00:00:00.000Z");
    assert.ok(blocked.body.upgradeUrl);
    assert.ok(blocked.retryAfterSeconds > 0);
  }
});

test("free monthly cap blocks at 15 across days", async () => {
  let clock = DAY1.getTime();
  const store = createMemoryCounterStore(() => clock);
  for (let day = 0; day < 3; day += 1) {
    clock = Date.UTC(2026, 11, 25 + day, 10);
    for (let i = 0; i < 5; i += 1) {
      const result = await reserve(store, { now: new Date(clock) });
      assert.equal(result.allowed, true, `day ${day} call ${i}`);
    }
  }
  clock = Date.UTC(2026, 11, 28, 10);
  const blocked = await reserve(store, { now: new Date(clock) });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.body.scope, "month");
    assert.equal(blocked.body.cap, 15);
    assert.equal(blocked.body.resetAt, "2027-01-01T00:00:00.000Z");
  }
});

test("vision weight 3 and refund restores allowance exactly once", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const vision = await reserve(store, { weight: AI_VISION_WEIGHT });
  assert.equal(vision.allowed, true);
  // 3 used of 5 daily: one text call fits, the next does not.
  assert.equal((await reserve(store)).allowed, true);
  assert.equal((await reserve(store)).allowed, true);
  assert.equal((await reserve(store)).allowed, false);
  if (vision.allowed) {
    await vision.refund();
    await vision.refund(); // idempotent
  }
  assert.equal((await reserve(store)).allowed, true);
  assert.equal((await reserve(store)).allowed, true);
  assert.equal((await reserve(store)).allowed, true);
  assert.equal((await reserve(store)).allowed, false);
});

test("plus and student tiers get their own caps", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  for (let i = 0; i < 30; i += 1) {
    assert.equal((await reserve(store, { plan: "plus" })).allowed, true);
  }
  const blocked = await reserve(store, { plan: "plus" });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.body.cap, 30);
});

test("spend ceiling 503 does not consume quota", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  // Pre-fill monthly spend at the €50 default ceiling.
  await store.increment("aevia:ai:spend:month:2026-12", 50_000_000, 3600);
  const blocked = await reserve(store);
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.status, 503);
  assert.equal(await store.get("aevia:ai:quota:month:user-1:2026-12"), null);
});

test("store failure fails closed with 503", async () => {
  const broken: CounterStore = {
    shared: true,
    increment: async () => { throw new Error("down"); },
    decrement: async () => {},
    get: async () => { throw new Error("down"); },
  };
  const result = await reserve(broken);
  assert.equal(result.allowed, false);
  if (!result.allowed) assert.equal(result.status, 503);
});

test("duplicate idempotency key is rejected, never runs provider uncharged", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const first = await reserve(store, { idempotencyKey: "req-1" });
  const retry = await reserve(store, { idempotencyKey: "req-1" });
  assert.equal(first.allowed, true);
  assert.equal(retry.allowed, false);
  if (!retry.allowed) assert.equal(retry.status, 409);
  assert.equal(await store.get("aevia:ai:quota:month:user-1:2026-12"), 1);
});

test("spend reservation is atomic: concurrent reserves cannot overshoot ceiling", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  // €49.985 already spent of €50; one €0.01 reservation fits, second must not.
  await store.increment("aevia:ai:spend:month:2026-12", 49_985_000, 3600);
  const [a, b] = await Promise.all([
    reserveAiCall({ userId: "user-a", plan: "free", now: DAY1, store }),
    reserveAiCall({ userId: "user-b", plan: "free", now: DAY1, store }),
  ]);
  assert.equal([a, b].filter((r) => r.allowed).length, 1);
});

test("refund releases the idempotency key: retry after refund is not 409", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const first = await reserve(store, { idempotencyKey: "req-refund" });
  assert.equal(first.allowed, true);
  if (first.allowed) await first.refund();
  const retry = await reserve(store, { idempotencyKey: "req-refund" });
  assert.equal(retry.allowed, true);
  // Quota charged exactly once across refund+retry.
  assert.equal(await store.get("aevia:ai:quota:month:user-1:2026-12"), 1);
});

test("cap rejection releases the idempotency key", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  for (let i = 0; i < 5; i += 1) assert.equal((await reserve(store)).allowed, true);
  const blocked = await reserve(store, { idempotencyKey: "req-cap" });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) assert.equal(blocked.status, 429);
  // Next day the same stable key must run, not 409.
  const nextDay = new Date("2026-12-28T10:00:00Z");
  const retry = await reserveAiCall({ userId: "user-1", plan: "free", now: nextDay, store, idempotencyKey: "req-cap" });
  assert.equal(retry.allowed, true);
});

test("refund budget caps the free-burn loop per account/day", async () => {
  delete process.env.AI_MAX_REFUNDS_PER_DAY; // default 10 units/day
  const store = createMemoryCounterStore(() => DAY1.getTime());
  // Plus plan (30/day) so the daily sub-cap does not mask the loop.
  for (let i = 0; i < 15; i += 1) {
    const result = await reserveAiCall({ userId: "looper", plan: "plus", now: DAY1, store });
    assert.equal(result.allowed, true, `loop ${i}`);
    if (result.allowed) await result.refund();
  }
  // First 10 refunds restored quota; the last 5 charges stand.
  assert.equal(await store.get("aevia:ai:quota:day:looper:2026-12-27"), 5);
  assert.equal(await store.get("aevia:ai:quota:month:looper:2026-12"), 5);
});

// --- Wave-3: scoped, untruncated server idempotency keys ---

test("scoped key: no 128-char truncation collisions", () => {
  const prefix = "k".repeat(128);
  const a = scopedAiIdempotencyKey("user-1", `${prefix}-AAAA`);
  const b = scopedAiIdempotencyKey("user-1", `${prefix}-BBBB`);
  assert.notEqual(a, b);
  // Deterministic for the same owner/key/scope.
  assert.equal(scopedAiIdempotencyKey("user-1", `${prefix}-AAAA`), a);
});

test("scoped key: scope and owner separate identical raw keys", () => {
  const base = scopedAiIdempotencyKey("user-1", "req-1", "estimate-task:bodyA");
  assert.notEqual(base, scopedAiIdempotencyKey("user-1", "req-1", "estimate-task:bodyB"));
  assert.notEqual(base, scopedAiIdempotencyKey("user-1", "req-1", "interpret-task:bodyA"));
  assert.notEqual(base, scopedAiIdempotencyKey("user-2", "req-1", "estimate-task:bodyA"));
});

test("reserve: keys differing only after char 128 do not false-409", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const prefix = "k".repeat(128);
  const first = await reserve(store, { idempotencyKey: `${prefix}-AAAA` });
  const second = await reserve(store, { idempotencyKey: `${prefix}-BBBB` });
  assert.equal(first.allowed, true);
  assert.equal(second.allowed, true);
});

test("reserve: same key under a different route+body scope is not a duplicate", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const first = await reserve(store, { idempotencyKey: "req-scope", idempotencyScope: "estimate-task:bodyA" });
  const otherScope = await reserve(store, { idempotencyKey: "req-scope", idempotencyScope: "estimate-task:bodyB" });
  assert.equal(first.allowed, true);
  assert.equal(otherScope.allowed, true);
  const sameScope = await reserve(store, { idempotencyKey: "req-scope", idempotencyScope: "estimate-task:bodyA" });
  assert.equal(sameScope.allowed, false);
  if (!sameScope.allowed) assert.equal(sameScope.status, 409);
});

// --- Wave-3: anonymous reservation releases on failure ---

function anon(store: CounterStore, overrides: Record<string, unknown> = {}) {
  return reserveAnonAiAttempt({
    ip: "203.0.113.7",
    now: DAY1,
    store,
    ...overrides,
  } as Parameters<typeof reserveAnonAiAttempt>[0]);
}

test("anon: IP quota allows 3/day and denies the 4th", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  for (let i = 0; i < 3; i += 1) assert.equal((await anon(store)).allowed, true);
  const fourth = await anon(store);
  assert.equal(fourth.allowed, false);
  if (!fourth.allowed) assert.equal(fourth.duplicate, false);
});

test("anon: release on provider failure restores IP quota and dedupe", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const first = await anon(store, { idempotencyKey: "anon-1", idempotencyScope: "estimate-task:b1" });
  assert.equal(first.allowed, true);
  if (first.allowed) await first.release();
  // Retry with the same key after the failure is not a duplicate and
  // does not burn a second IP unit.
  const retry = await anon(store, { idempotencyKey: "anon-1", idempotencyScope: "estimate-task:b1" });
  assert.equal(retry.allowed, true);
  assert.equal(await store.get("aevia:ai:anon:day:203.0.113.7:2026-12-27"), 1);
});

test("anon: duplicate in-flight key is flagged duplicate and burns no IP quota", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  const first = await anon(store, { idempotencyKey: "anon-dup", idempotencyScope: "estimate-task:b1" });
  assert.equal(first.allowed, true);
  const dup = await anon(store, { idempotencyKey: "anon-dup", idempotencyScope: "estimate-task:b1" });
  assert.equal(dup.allowed, false);
  if (!dup.allowed) assert.equal(dup.duplicate, true);
  assert.equal(await store.get("aevia:ai:anon:day:203.0.113.7:2026-12-27"), 1);
  // Same key, different body scope: a different request, not a dup.
  const other = await anon(store, { idempotencyKey: "anon-dup", idempotencyScope: "estimate-task:b2" });
  assert.equal(other.allowed, true);
});

test("anon: IP-quota denial releases the dedupe key for a later retry", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  for (let i = 0; i < 3; i += 1) assert.equal((await anon(store)).allowed, true);
  const denied = await anon(store, { idempotencyKey: "anon-late", idempotencyScope: "estimate-task:b9" });
  assert.equal(denied.allowed, false);
  const nextDay = new Date("2026-12-28T10:00:00Z");
  const retry = await reserveAnonAiAttempt({
    ip: "203.0.113.7", now: nextDay, store,
    idempotencyKey: "anon-late", idempotencyScope: "estimate-task:b9",
  });
  assert.equal(retry.allowed, true);
});

test("anon: success without release keeps the quota unit (no free retries)", async () => {
  const store = createMemoryCounterStore(() => DAY1.getTime());
  for (let i = 0; i < 3; i += 1) assert.equal((await anon(store)).allowed, true);
  assert.equal((await anon(store)).allowed, false);
});

test("production without shared store fails closed unless AI_ALLOW_MEMORY_COUNTERS=true", async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevFlag = process.env.AI_ALLOW_MEMORY_COUNTERS;
  try {
    process.env.NODE_ENV = "production";
    delete process.env.AI_ALLOW_MEMORY_COUNTERS;
    const store = createMemoryCounterStore(() => DAY1.getTime());
    assert.equal(store.shared, false);
    const blocked = await reserve(store);
    assert.equal(blocked.allowed, false);
    if (!blocked.allowed) assert.equal(blocked.status, 503);

    process.env.AI_ALLOW_MEMORY_COUNTERS = "true";
    const store2 = createMemoryCounterStore(() => DAY1.getTime());
    const allowed = await reserve(store2);
    assert.equal(allowed.allowed, true);
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prevEnv;
    if (prevFlag === undefined) delete process.env.AI_ALLOW_MEMORY_COUNTERS; else process.env.AI_ALLOW_MEMORY_COUNTERS = prevFlag;
  }
});
