import assert from "node:assert/strict";
import test from "node:test";
const { aggregateAnalytics } = await import("./analytics-server.ts");
const now = Date.parse("2026-12-29T12:00:00Z");
const ev = (user: string | null, event: string, daysAgo: number, props = {}) => ({
  user_id: user, session_id: `s-${user ?? "anon"}`, event, props,
  created_at: new Date(now - daysAgo * 86_400_000).toISOString(),
});
test("funnel, retention, session time, AI spend aggregate", () => {
  const a = aggregateAnalytics([
    ev("u1", "signup_started", 10), ev("u1", "signup_completed", 10),
    ev("u1", "first_plan_applied", 9), ev("u1", "session_time", 0, { active_minutes: 12 }),
    ev("u2", "signup_completed", 10), ev(null, "signup_started", 0),
  ], [
    { user_id: "u1", day: "2026-12-29", count: 5, calls: 4, input_tokens: 1000, output_tokens: 500, cost_micro_eur: 2500 },
    { user_id: "u2", day: "2026-12-29", count: 1, calls: 1, input_tokens: 100, output_tokens: 50, cost_micro_eur: 300 },
  ], now);
  assert.equal(a.funnel.find((f) => f.event === "signup_completed")?.actors, 2);
  assert.equal(a.dau, 2); // u1 + anon
  assert.equal(a.sessionMinutesAvg, 12);
  assert.equal(a.retention.find((r) => r.day === 7)?.kept, 1);
  assert.equal(a.ai.calls, 5);
  assert.ok(Math.abs(a.ai.costEur - 0.0028) < 1e-9);
  assert.equal(a.ai.topUsers[0].userId, "u1");
});
test("empty data is honest zeros/nulls", () => {
  const a = aggregateAnalytics([], [], now);
  assert.equal(a.mau, 0); assert.equal(a.sessionMinutesAvg, null);
  assert.equal(a.retention[0].rate, null);
});
