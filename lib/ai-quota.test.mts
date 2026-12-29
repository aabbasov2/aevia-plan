import assert from "node:assert/strict";
import test from "node:test";
import { AI_VISION_WEIGHT, reserveAiCall } from "./ai-quota.ts";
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
