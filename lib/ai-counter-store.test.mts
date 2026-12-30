import assert from "node:assert/strict";
import test from "node:test";
import {
  createSupabaseCounterStore,
  type CounterRpcClient,
} from "./ai-counter-store.ts";
import { reserveAiCall, reserveAnonAiAttempt } from "./ai-quota.ts";
import type { CounterStore } from "./shared-rate-limit.ts";

// Fake Postgres for migration 202612300008's RPCs. Each rpc() mutates
// synchronously before returning its promise, which mirrors the SQL
// upsert's per-row atomicity: concurrent JS callers can interleave
// between awaits but never inside one counter operation — exactly the
// guarantee the real row lock gives across app instances.
class FakeCounterDb {
  rows = new Map<string, { value: number; expiresAt: number }>();
  fail = false;
  clock: () => number;
  constructor(clock: () => number) {
    this.clock = clock;
  }
  async rpc(fn: string, args: Record<string, unknown>) {
    if (this.fail) return { data: null, error: new Error("fake db down") };
    const now = this.clock();
    const key = String(args.p_key);
    const live = () => {
      const row = this.rows.get(key);
      return row && row.expiresAt > now ? row : undefined;
    };
    if (fn === "ai_counter_increment") {
      const amount = Number(args.p_amount);
      const ttlMs = Number(args.p_ttl_seconds) * 1000;
      const row = live();
      if (!row) {
        this.rows.set(key, { value: amount, expiresAt: now + ttlMs });
        return { data: amount, error: null };
      }
      row.value += amount; // expiry NOT extended, like the SQL
      return { data: row.value, error: null };
    }
    if (fn === "ai_counter_decrement") {
      const row = live();
      if (row) row.value = Math.max(0, row.value - Math.max(0, Number(args.p_amount)));
      return { data: row?.value ?? 0, error: null };
    }
    if (fn === "ai_counter_get") {
      return { data: live()?.value ?? null, error: null };
    }
    return { data: null, error: new Error(`unknown rpc ${fn}`) };
  }
  client(): CounterRpcClient {
    return { rpc: (fn, args) => this.rpc(fn, args) };
  }
}

const T0 = Date.parse("2026-12-27T10:00:00Z");
const DAY1 = new Date(T0);

function twoInstances(clock: () => number = () => T0) {
  const db = new FakeCounterDb(clock);
  const a = createSupabaseCounterStore(db.client());
  const b = createSupabaseCounterStore(db.client());
  return { db, a, b };
}

test("supabase counter store mirrors CounterStore semantics", async () => {
  let clock = T0;
  const db = new FakeCounterDb(() => clock);
  const store = createSupabaseCounterStore(db.client());
  assert.equal(store.shared, true);
  assert.equal(await store.get("k"), null);
  assert.equal(await store.increment("k", 5, 10), 5);
  clock += 5_000;
  assert.equal(await store.increment("k", 3, 10), 8);
  // TTL was set at creation (t0+10s) and NOT extended by the second call.
  clock += 6_000;
  assert.equal(await store.get("k"), null);
  assert.equal(await store.increment("k", 2, 10), 2);
  await store.decrement("k", 99);
  assert.equal(await store.get("k"), 0);
  await store.decrement("missing", 1); // no-op, no throw
});

test("two store instances over one DB enforce the monthly cap globally", async () => {
  const { a, b } = twoInstances();
  const stores = [a, b];
  // Free plan: 5/day, 15/month. Alternate instances across 3 days.
  for (let day = 0; day < 3; day += 1) {
    const now = new Date(Date.UTC(2026, 11, 25 + day, 10));
    for (let i = 0; i < 5; i += 1) {
      const r = await reserveAiCall({
        userId: "user-x", plan: "free", now, store: stores[(day + i) % 2],
      });
      assert.equal(r.allowed, true, `day ${day} call ${i}`);
    }
  }
  const blocked = await reserveAiCall({
    userId: "user-x", plan: "free",
    now: new Date(Date.UTC(2026, 11, 28, 10)), store: a,
  });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.scope, "month");
    assert.equal(blocked.body.cap, 15);
  }
});

test("vision weight and refund release are visible across instances", async () => {
  const { a, b } = twoInstances();
  const vision = await reserveAiCall({
    userId: "user-v", plan: "free", weight: 3, now: DAY1, store: a,
  });
  assert.equal(vision.allowed, true);
  // Day count is already 3 globally; a second vision (3) on the OTHER
  // instance would take it to 6 > 5, so it is denied there too.
  const second = await reserveAiCall({
    userId: "user-v", plan: "free", weight: 3, now: DAY1, store: b,
  });
  assert.equal(second.allowed, false);
  if (!second.allowed) assert.equal(second.body.scope, "day");
  // Refund the first reservation (reserved on A) and B can reserve.
  if (vision.allowed) await vision.refund();
  const after = await reserveAiCall({
    userId: "user-v", plan: "free", weight: 3, now: DAY1, store: b,
  });
  assert.equal(after.allowed, true);
});

test("idempotency dedupe holds across instances", async () => {
  const { a, b } = twoInstances();
  const input = {
    userId: "user-i", plan: "plus" as const, now: DAY1,
    idempotencyKey: "key-1", idempotencyScope: "route:bodyhash",
  };
  const first = await reserveAiCall({ ...input, store: a });
  assert.equal(first.allowed, true);
  const dup = await reserveAiCall({ ...input, store: b });
  assert.equal(dup.allowed, false);
  if (!dup.allowed) assert.equal(dup.status, 409);
});

test("RPC failure fails closed: 503 for signed-in and anon reservations", async () => {
  const { db, a } = twoInstances();
  db.fail = true;
  const signedIn = await reserveAiCall({
    userId: "user-f", plan: "plus", now: DAY1, store: a,
  });
  assert.equal(signedIn.allowed, false);
  if (!signedIn.allowed) assert.equal(signedIn.status, 503);
  const anon = await reserveAnonAiAttempt({ ip: "203.0.113.7", now: DAY1, store: a });
  assert.equal(anon.allowed, false);
});

test("concurrent reserves across instances cannot overshoot the EUR ceiling", async () => {
  const { db, a, b } = twoInstances();
  const prevMonth = process.env.AI_MONTHLY_SPEND_CEILING_EUR;
  const prevDay = process.env.AI_DAILY_SPEND_CEILING_EUR;
  const prevReserve = process.env.AI_SPEND_RESERVE_MICRO_EUR_PER_UNIT;
  // EUR 0.05 ceiling, EUR 0.01 reserve per call -> exactly 5 fit.
  process.env.AI_MONTHLY_SPEND_CEILING_EUR = "0.05";
  process.env.AI_DAILY_SPEND_CEILING_EUR = "0"; // daily guard disabled
  process.env.AI_SPEND_RESERVE_MICRO_EUR_PER_UNIT = "10000";
  try {
    const stores: CounterStore[] = [a, b];
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        reserveAiCall({
          userId: `race-user-${i}`, plan: "plus", now: DAY1,
          store: stores[i % 2],
        })),
    );
    const allowed = results.filter((r) => r.allowed);
    assert.equal(allowed.length, 5);
    for (const r of results) {
      if (!r.allowed) {
        assert.equal(r.status, 503);
        assert.equal(r.body.scope, "month");
      }
    }
    // Denied reservations rolled their spend back: the global month
    // counter sits exactly at the ceiling, never above it.
    const monthRow = db.rows.get("aevia:ai:spend:month:2026-12");
    assert.equal(monthRow?.value, 50_000);
  } finally {
    if (prevMonth === undefined) delete process.env.AI_MONTHLY_SPEND_CEILING_EUR;
    else process.env.AI_MONTHLY_SPEND_CEILING_EUR = prevMonth;
    if (prevDay === undefined) delete process.env.AI_DAILY_SPEND_CEILING_EUR;
    else process.env.AI_DAILY_SPEND_CEILING_EUR = prevDay;
    if (prevReserve === undefined) delete process.env.AI_SPEND_RESERVE_MICRO_EUR_PER_UNIT;
    else process.env.AI_SPEND_RESERVE_MICRO_EUR_PER_UNIT = prevReserve;
  }
});
