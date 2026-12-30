import assert from "node:assert/strict";
import test from "node:test";
import {
  checkAiSpendCeiling,
  dailyCeilingEur,
  estimateCostMicroEur,
  monthlyCeilingEur,
  recordAiSpend,
  reserveAiSpend,
  type SpendAlert,
} from "./ai-spend.ts";
import { createMemoryCounterStore } from "./shared-rate-limit.ts";

const NOW = new Date("2026-12-27T10:00:00Z");

test("ceiling defaults to €50/month with €5/day burst guard, env overrides", () => {
  delete process.env.AI_MONTHLY_SPEND_CEILING_EUR;
  delete process.env.AI_DAILY_SPEND_CEILING_EUR;
  assert.equal(monthlyCeilingEur(), 50);
  assert.equal(dailyCeilingEur(), 5);
  process.env.AI_MONTHLY_SPEND_CEILING_EUR = "120";
  assert.equal(monthlyCeilingEur(), 120);
  assert.equal(dailyCeilingEur(), 12);
  process.env.AI_DAILY_SPEND_CEILING_EUR = "0";
  assert.equal(dailyCeilingEur(), 0);
  delete process.env.AI_MONTHLY_SPEND_CEILING_EUR;
  delete process.env.AI_DAILY_SPEND_CEILING_EUR;
});

test("cost estimate: Luna far cheaper than Terra, cached input discounted, flat fallback", () => {
  delete process.env.AI_COST_ESTIMATE_MULTIPLIER;
  const gpt = estimateCostMicroEur("gpt-6-luna", 2500, 600);
  const qwen = estimateCostMicroEur("gpt-6.1-terra", 2500, 600);
  assert.ok(gpt > 0 && gpt < qwen / 3, `gpt=${gpt} qwen=${qwen}`);
  assert.equal(estimateCostMicroEur("gpt-6-luna", 0, 0), 3000);
  // Fully cached input bills at the cached rate, not the fresh rate.
  assert.ok(estimateCostMicroEur("gpt-6-luna", 2500, 600, 2500) < gpt);
  // Unknown models price conservatively like Terra.
  assert.equal(
    estimateCostMicroEur("unknown/model", 2500, 600),
    estimateCostMicroEur("gpt-6.1-terra", 2500, 600),
  );
});

test("ceiling blocks at 100% monthly and at daily burst guard", async () => {
  delete process.env.AI_MONTHLY_SPEND_CEILING_EUR;
  delete process.env.AI_DAILY_SPEND_CEILING_EUR;
  const store = createMemoryCounterStore(() => NOW.getTime());
  assert.equal((await checkAiSpendCeiling({ now: NOW, store })).allowed, true);
  await store.increment("aevia:ai:spend:day:2026-12-27", 5_000_000, 3600);
  const daily = await checkAiSpendCeiling({ now: NOW, store });
  assert.equal(daily.allowed, false);
  if (!daily.allowed) assert.equal(daily.scope, "day");

  const store2 = createMemoryCounterStore(() => NOW.getTime());
  await store2.increment("aevia:ai:spend:month:2026-12", 50_000_000, 3600);
  const monthly = await checkAiSpendCeiling({ now: NOW, store: store2 });
  assert.equal(monthly.allowed, false);
  if (!monthly.allowed) {
    assert.equal(monthly.scope, "month");
    assert.equal(monthly.resetAt, "2027-01-01T00:00:00.000Z");
  }
});

test("recordAiSpend fires each threshold alert once per month", async () => {
  delete process.env.AI_MONTHLY_SPEND_CEILING_EUR;
  const store = createMemoryCounterStore(() => NOW.getTime());
  const alerts: SpendAlert[] = [];
  const alert = (a: SpendAlert) => { alerts.push(a); };
  // Jump straight past 50% (€25) in one recorded call.
  await store.increment("aevia:ai:spend:month:2026-12", 24_999_000, 3600);
  const first = await recordAiSpend({
    model: "gpt-6.1-terra", route: "import-calendar",
    inputTokens: 100_000, outputTokens: 100_000,
    now: NOW, store, alert,
  });
  assert.ok(first && first.thresholdsCrossed.includes(50));
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].thresholdPercent, 50);
  // Further spend below 80% does not re-alert 50%.
  await recordAiSpend({
    model: "gpt-6-luna", route: "interpret-task",
    inputTokens: 1000, outputTokens: 1000,
    now: NOW, store, alert,
  });
  assert.equal(alerts.length, 1);
});

test("recordAiSpend alert fires when a reserved text call crosses a threshold", async () => {
  delete process.env.AI_MONTHLY_SPEND_CEILING_EUR;
  delete process.env.AI_DAILY_SPEND_CEILING_EUR;
  const store = createMemoryCounterStore(() => NOW.getTime());
  const alerts: SpendAlert[] = [];
  // €24.995 already spent; a normal reserved text call (reserve €0.01,
  // actual ~€0.0056 on Luna rates) crosses the 50% line (€25). Regression: previous
  // spend was computed as total-minus-delta, adding the reservation back
  // in, so the alert never fired on reserved calls.
  await store.increment("aevia:ai:spend:month:2026-12", 24_995_000, 3600);
  const reserve = await reserveAiSpend({ now: NOW, store });
  assert.equal(reserve.allowed, true);
  const recorded = await recordAiSpend({
    model: "gpt-6-luna", route: "interpret-task",
    inputTokens: 20_000, outputTokens: 8_000,
    now: NOW, store, alert: (a) => { alerts.push(a); },
    reservedMicroEur: reserve.allowed ? reserve.reserveMicro : 0,
  });
  assert.ok(recorded && recorded.monthSpentEur >= 25);
  assert.deepEqual(recorded?.thresholdsCrossed, [50]);
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].thresholdPercent, 50);
});

test("anon sub-ceiling stops rotating-IP burn inside the global €50", async () => {
  delete process.env.AI_ANON_DAILY_SPEND_CEILING_EUR;
  delete process.env.AI_ANON_MONTHLY_SPEND_CEILING_EUR;
  const store = createMemoryCounterStore(() => NOW.getTime());
  // Anon day slice (€2 default) already spent; global day/month are empty.
  await store.increment("aevia:ai:spend:anon:day:2026-12-27", 2_000_000, 3600);
  const anon = await reserveAiSpend({ scope: "anon", now: NOW, store });
  assert.equal(anon.allowed, false);
  if (!anon.allowed) assert.equal(anon.scope, "anon_day");
  // Denied anon never touched global counters; account spend still works.
  assert.equal(await store.get("aevia:ai:spend:month:2026-12"), null);
  const account = await reserveAiSpend({ now: NOW, store });
  assert.equal(account.allowed, true);
});

test("anon reserve/record/release settle anon and global counters together", async () => {
  const { releaseAiSpendReserve } = await import("./ai-spend.ts");
  const store = createMemoryCounterStore(() => NOW.getTime());
  const reserve = await reserveAiSpend({ scope: "anon", now: NOW, store });
  assert.equal(reserve.allowed, true);
  if (!reserve.allowed) return;
  await recordAiSpend({
    model: "openai/gpt-oss-120b", route: "estimate-task",
    inputTokens: 1000, outputTokens: 200, now: NOW, store,
    reservedMicroEur: reserve.reserveMicro, scope: "anon",
    alert: () => {},
  });
  const anonMonth = await store.get("aevia:ai:spend:anon:month:2026-12");
  const globalMonth = await store.get("aevia:ai:spend:month:2026-12");
  assert.ok(anonMonth !== null && anonMonth > 0 && anonMonth < reserve.reserveMicro);
  assert.equal(anonMonth, globalMonth);

  const store2 = createMemoryCounterStore(() => NOW.getTime());
  const reserve2 = await reserveAiSpend({ scope: "anon", now: NOW, store: store2 });
  assert.equal(reserve2.allowed, true);
  if (!reserve2.allowed) return;
  await releaseAiSpendReserve(reserve2.reserveMicro, { now: NOW, store: store2, scope: "anon" });
  assert.equal(await store2.get("aevia:ai:spend:anon:month:2026-12"), 0);
  assert.equal(await store2.get("aevia:ai:spend:month:2026-12"), 0);
});
