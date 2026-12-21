import assert from "node:assert/strict";
import test from "node:test";
import { checkRateLimit, clearRateLimitsForTest } from "./rate-limit.ts";

test("allows requests up to the limit, then blocks with retry guidance", () => {
  clearRateLimitsForTest();
  assert.equal(checkRateLimit("user-1", 2, 60_000, 1_000).allowed, true);
  assert.equal(checkRateLimit("user-1", 2, 60_000, 2_000).allowed, true);
  const blocked = checkRateLimit("user-1", 2, 60_000, 3_000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterSeconds, 58);
});

test("resets after the window and keeps keys separate", () => {
  clearRateLimitsForTest();
  assert.equal(checkRateLimit("user-1", 1, 1_000, 1_000).allowed, true);
  assert.equal(checkRateLimit("user-2", 1, 1_000, 1_100).allowed, true);
  assert.equal(checkRateLimit("user-1", 1, 1_000, 2_001).allowed, true);
});
