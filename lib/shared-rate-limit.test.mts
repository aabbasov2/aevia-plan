import assert from "node:assert/strict";
import test from "node:test";
import { checkSharedRateLimit, createMemoryCounterStore } from "./shared-rate-limit.ts";
import { clearRateLimitsForTest } from "./rate-limit.ts";

test("memory fallback: single AI bucket allows 10/min then blocks", async () => {
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  clearRateLimitsForTest();
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await checkSharedRateLimit("ai:user-1", 10, 60_000)).allowed, true);
  }
  const blocked = await checkSharedRateLimit("ai:user-1", 10, 60_000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds > 0);
});

test("upstash path expires only on first hit and reports TTL retry-after", async () => {
  process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  const pipelines: unknown[] = [];
  let count = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    const commands = JSON.parse(init.body) as string[][];
    pipelines.push(commands);
    const results = commands.map(([cmd]) => {
      if (cmd === "INCR") { count += 1; return { result: count }; }
      if (cmd === "TTL") return { result: 42 };
      return { result: 1 };
    });
    return { ok: true, json: async () => results };
  }) as typeof fetch;
  try {
    await checkSharedRateLimit("ai:user-2", 10, 60_000);
    await checkSharedRateLimit("ai:user-2", 10, 60_000);
    const expireCalls = pipelines.filter((p) =>
      JSON.stringify(p).includes('"EXPIRE"'),
    );
    assert.equal(expireCalls.length, 1, "EXPIRE only when count is first");
    count = 10;
    const blocked = await checkSharedRateLimit("ai:user-2", 10, 60_000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSeconds, 42);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});

test("configured-but-down limiter fails closed for AI, open otherwise", async () => {
  process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error("down"); }) as typeof fetch;
  clearRateLimitsForTest();
  try {
    const ai = await checkSharedRateLimit("ai:user-3", 10, 60_000, { failClosed: true });
    assert.equal(ai.allowed, false);
    const core = await checkSharedRateLimit("account-delete:user-3", 5, 60_000);
    assert.equal(core.allowed, true);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
  }
});

test("memory counter store: weighted increment, floored decrement, expiry", async () => {
  let clock = 1_000_000;
  const store = createMemoryCounterStore(() => clock);
  assert.equal(await store.increment("k", 3, 60), 3);
  assert.equal(await store.increment("k", 3, 60), 6);
  await store.decrement("k", 10);
  assert.equal(await store.get("k"), 0);
  clock += 61_000;
  assert.equal(await store.get("k"), null);
  assert.equal(await store.increment("k", 1, 60), 1);
});
