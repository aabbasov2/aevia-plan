import { type CounterStore } from "./shared-rate-limit.ts";
import { defaultAiCounterStore } from "./ai-counter-store.ts";

// Global AI spend ceiling + cost recording (Patch 4). Amounts are integer
// micro-EUR (€1 = 1,000,000) in shared counters so increments stay atomic.
// No prompt/response content is ever recorded — model, route, token counts
// and estimated cost only.
//
// Env:
// - AI_MONTHLY_SPEND_CEILING_EUR: hard monthly ceiling, default €50 (beta
//   starting point from spec; Aziz decision still open). At 100% AI routes
//   return an honest 503; deterministic planning is unaffected.
// - AI_DAILY_SPEND_CEILING_EUR: burst guard, default monthly/10. Set 0 to
//   disable the daily guard.
// - AI_SPEND_ALERT_WEBHOOK_URL: optional POST target for 50/80/100% alerts
//   (no keys needed; structured console.warn fires regardless).
// - AI_COST_ESTIMATE_MULTIPLIER: scale estimates if provider prices move.
// - AI_EST_COST_MICRO_EUR_PER_CALL: flat estimate when the provider returns
//   no usage object (default 3000 = €0.003, deliberately conservative).
// - AI_ANON_DAILY_SPEND_CEILING_EUR / AI_ANON_MONTHLY_SPEND_CEILING_EUR:
//   sub-ceilings for anonymous AI (signup estimate), defaults €2/day and
//   €10/month, INSIDE the global ceiling. Rotating IPs can exhaust the
//   anon slice but can never burn the whole €50 signed-in users need.
//   Set 0 to disable anonymous AI spend entirely.

const MICRO_PER_EUR = 1_000_000;
const DEFAULT_MONTHLY_CEILING_EUR = 50;
const ALERT_THRESHOLDS = [50, 80, 100] as const;

// USD per 1M tokens, OpenAI list prices verified 2026-12-30
// (developers.openai.com/api/docs/pricing). Luna cached input is $0.01;
// EU data residency, if approved later, adds 10% — bump rates then via
// AI_COST_ESTIMATE_MULTIPLIER=1.1 or edit here. Converted at the planning
// rate €1 = $1.08. Estimates, not invoices — reconcile against the
// OpenAI usage dashboard before raising the ceiling.
const MODEL_RATES_USD_PER_1M: Record<string, { input: number; cachedInput: number; output: number }> = {
  "gpt-6-luna": { input: 0.10, cachedInput: 0.01, output: 0.50 },
  "gpt-6.1-terra": { input: 1.0, cachedInput: 0.05, output: 5.0 },
};
// Unknown model: price like Terra (10x Luna) so the ceiling trips early.
const FALLBACK_RATE = { input: 1.0, cachedInput: 0.05, output: 5.0 };
const USD_PER_EUR = 1.08;

export function monthlyCeilingEur() {
  const parsed = Number(process.env.AI_MONTHLY_SPEND_CEILING_EUR);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MONTHLY_CEILING_EUR;
}

export function dailyCeilingEur() {
  const raw = process.env.AI_DAILY_SPEND_CEILING_EUR;
  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed; // 0 disables
  }
  return monthlyCeilingEur() / 10;
}

export type AiSpendScope = "account" | "anon";

export function anonDailyCeilingEur() {
  const raw = process.env.AI_ANON_DAILY_SPEND_CEILING_EUR;
  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed; // 0 = no anon AI
  }
  return 2;
}

export function anonMonthlyCeilingEur() {
  const raw = process.env.AI_ANON_MONTHLY_SPEND_CEILING_EUR;
  if (raw !== undefined && raw !== "") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return 10;
}

export function estimateCostMicroEur(
  model: string,
  inputTokens: number,
  outputTokens: number,
  cachedInputTokens = 0,
) {
  const multiplierRaw = Number(process.env.AI_COST_ESTIMATE_MULTIPLIER);
  const multiplier = Number.isFinite(multiplierRaw) && multiplierRaw > 0 ? multiplierRaw : 1;
  if (inputTokens <= 0 && outputTokens <= 0) {
    const flat = Number(process.env.AI_EST_COST_MICRO_EUR_PER_CALL);
    return Math.round((Number.isFinite(flat) && flat > 0 ? flat : 3000) * multiplier);
  }
  const rate = MODEL_RATES_USD_PER_1M[model] ?? FALLBACK_RATE;
  const cached = Math.min(Math.max(cachedInputTokens, 0), inputTokens);
  const usd = ((inputTokens - cached) * rate.input + cached * rate.cachedInput + outputTokens * rate.output) / 1_000_000;
  return Math.max(1, Math.round((usd / USD_PER_EUR) * MICRO_PER_EUR * multiplier));
}

function monthKey(now: Date) {
  return `aevia:ai:spend:month:${now.toISOString().slice(0, 7)}`;
}
function dayKey(now: Date) {
  return `aevia:ai:spend:day:${now.toISOString().slice(0, 10)}`;
}
function anonMonthKey(now: Date) {
  return `aevia:ai:spend:anon:month:${now.toISOString().slice(0, 7)}`;
}
function anonDayKey(now: Date) {
  return `aevia:ai:spend:anon:day:${now.toISOString().slice(0, 10)}`;
}
function nextMonthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
function nextDayStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

export type SpendCeilingResult =
  | { allowed: true; monthSpentEur: number; ceilingEur: number }
  | {
      allowed: false;
      scope: "month" | "day";
      spentEur: number;
      ceilingEur: number;
      resetAt: string;
      retryAfterSeconds: number;
    };

/**
 * Throws if the shared store is configured but unreachable — callers fail
 * closed (503) rather than spending blind.
 */
export async function checkAiSpendCeiling(
  options: { now?: Date; store?: CounterStore } = {},
): Promise<SpendCeilingResult> {
  const now = options.now ?? new Date();
  const store = options.store ?? defaultAiCounterStore();
  const ceilingEur = monthlyCeilingEur();
  const dailyEur = dailyCeilingEur();
  const [monthMicro, dayMicro] = await Promise.all([
    store.get(monthKey(now)),
    dailyEur > 0 ? store.get(dayKey(now)) : Promise.resolve(null),
  ]);
  const monthSpentEur = (monthMicro ?? 0) / MICRO_PER_EUR;
  if (monthSpentEur >= ceilingEur) {
    const resetAt = nextMonthStart(now);
    return {
      allowed: false,
      scope: "month",
      spentEur: monthSpentEur,
      ceilingEur,
      resetAt: resetAt.toISOString(),
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)),
    };
  }
  const daySpentEur = (dayMicro ?? 0) / MICRO_PER_EUR;
  if (dailyEur > 0 && daySpentEur >= dailyEur) {
    const resetAt = nextDayStart(now);
    return {
      allowed: false,
      scope: "day",
      spentEur: daySpentEur,
      ceilingEur: dailyEur,
      resetAt: resetAt.toISOString(),
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)),
    };
  }
  return { allowed: true, monthSpentEur, ceilingEur };
}

export type SpendAlert = {
  thresholdPercent: number;
  monthSpentEur: number;
  ceilingEur: number;
  month: string;
};

async function defaultAlert(alert: SpendAlert) {
  console.warn("[ai-spend-alert]", JSON.stringify(alert));
  const webhook = process.env.AI_SPEND_ALERT_WEBHOOK_URL;
  if (!webhook) return;
  try {
    await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "aevia_ai_spend_alert", ...alert }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Alert delivery must never break an AI request; console.warn above is
    // the floor. Wire a monitored webhook before public launch.
  }
}

/**
 * Record one billed provider attempt (fallbacks included — each attempt
 * that returns usage is recorded separately by the caller). Fires each
 * 50/80/100% monthly alert at most once per month via a shared counter.
 * Never throws into the request path; returns null on store failure.
 */
export function spendReserveMicroEur(weight = 1) {
  const parsed = Number(process.env.AI_SPEND_RESERVE_MICRO_EUR_PER_UNIT);
  const perUnit = Number.isFinite(parsed) && parsed > 0 ? parsed : 10_000;
  return Math.round(perUnit * Math.max(1, weight));
}

/**
 * Atomically reserve estimated spend against month/day ceilings BEFORE the
 * provider call. Concurrent requests cannot all pass a check-then-record
 * gate: the increment itself is the check, rolled back when over ceiling.
 * recordAiSpend later adjusts by (actual - reserved); if recording fails,
 * the reservation stays counted (fail-closed, never undercounts).
 */
export async function reserveAiSpend(input: { weight?: number; now?: Date; store?: CounterStore; scope?: AiSpendScope }) {
  const now = input.now ?? new Date();
  const store = input.store ?? defaultAiCounterStore();
  const reserveMicro = spendReserveMicroEur(input.weight);
  const ceilingEur = monthlyCeilingEur();
  const dailyEur = dailyCeilingEur();
  const anon = input.scope === "anon";
  const rollbackAnon = async () => {
    if (!anon) return;
    await store.decrement(anonMonthKey(now), reserveMicro);
    await store.decrement(anonDayKey(now), reserveMicro);
  };
  if (anon) {
    // Sub-ceiling first: denied anon traffic never touches the global
    // counters signed-in users depend on.
    const anonMonthTotal = await store.increment(anonMonthKey(now), reserveMicro, 40 * 24 * 3600);
    if (anonMonthTotal > anonMonthlyCeilingEur() * MICRO_PER_EUR) {
      await store.decrement(anonMonthKey(now), reserveMicro);
      const resetAt = nextMonthStart(now);
      return { allowed: false as const, scope: "anon_month" as const, resetAt: resetAt.toISOString(), retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)) };
    }
    const anonDayTotal = await store.increment(anonDayKey(now), reserveMicro, 2 * 24 * 3600);
    if (anonDayTotal > anonDailyCeilingEur() * MICRO_PER_EUR) {
      await rollbackAnon();
      const resetAt = nextDayStart(now);
      return { allowed: false as const, scope: "anon_day" as const, resetAt: resetAt.toISOString(), retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)) };
    }
  }
  const monthTotal = await store.increment(monthKey(now), reserveMicro, 40 * 24 * 3600);
  if (monthTotal > ceilingEur * MICRO_PER_EUR) {
    await store.decrement(monthKey(now), reserveMicro);
    await rollbackAnon();
    const resetAt = nextMonthStart(now);
    return { allowed: false as const, scope: "month" as const, resetAt: resetAt.toISOString(), retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)) };
  }
  if (dailyEur > 0) {
    const dayTotal = await store.increment(dayKey(now), reserveMicro, 2 * 24 * 3600);
    if (dayTotal > dailyEur * MICRO_PER_EUR) {
      await store.decrement(dayKey(now), reserveMicro);
      await store.decrement(monthKey(now), reserveMicro);
      await rollbackAnon();
      const resetAt = nextDayStart(now);
      return { allowed: false as const, scope: "day" as const, resetAt: resetAt.toISOString(), retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)) };
    }
  }
  return { allowed: true as const, reserveMicro };
}

export async function releaseAiSpendReserve(reserveMicro: number, options: { now?: Date; store?: CounterStore; scope?: AiSpendScope } = {}) {
  const now = options.now ?? new Date();
  const store = options.store ?? defaultAiCounterStore();
  await store.decrement(monthKey(now), reserveMicro);
  await store.decrement(dayKey(now), reserveMicro);
  if (options.scope === "anon") {
    await store.decrement(anonMonthKey(now), reserveMicro);
    await store.decrement(anonDayKey(now), reserveMicro);
  }
}

export async function recordAiSpend(input: {
  model: string;
  route: string;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  now?: Date;
  store?: CounterStore;
  alert?: (alert: SpendAlert) => Promise<void> | void;
  /** Reservation already counted by reserveAiSpend; only the delta is added. */
  reservedMicroEur?: number;
  /** "anon" also settles the delta against the anon sub-ceiling counters. */
  scope?: AiSpendScope;
}) {
  const now = input.now ?? new Date();
  const store = input.store ?? defaultAiCounterStore();
  const costMicroEur = estimateCostMicroEur(
    input.model,
    input.inputTokens ?? 0,
    input.outputTokens ?? 0,
    input.cachedInputTokens ?? 0,
  );
  const deltaMicro = costMicroEur - (input.reservedMicroEur ?? 0);
  try {
    let monthTotalMicro: number;
    if (deltaMicro >= 0) {
      monthTotalMicro = await store.increment(monthKey(now), deltaMicro, 40 * 24 * 3600);
    } else {
      await store.decrement(monthKey(now), -deltaMicro);
      monthTotalMicro = (await store.get(monthKey(now))) ?? 0;
    }
    if (deltaMicro >= 0) await store.increment(dayKey(now), deltaMicro, 2 * 24 * 3600);
    else await store.decrement(dayKey(now), -deltaMicro);
    if (input.scope === "anon") {
      if (deltaMicro >= 0) {
        await store.increment(anonMonthKey(now), deltaMicro, 40 * 24 * 3600);
        await store.increment(anonDayKey(now), deltaMicro, 2 * 24 * 3600);
      } else {
        await store.decrement(anonMonthKey(now), -deltaMicro);
        await store.decrement(anonDayKey(now), -deltaMicro);
      }
    }
    const ceilingEur = monthlyCeilingEur();
    const monthSpentEur = monthTotalMicro / MICRO_PER_EUR;
    // Spend before this call = total after minus this call's actual cost.
    // (monthTotal - delta would add the reservation back in, inflating
    // "previous" above the alert line so 50/80/100% alerts never fired
    // on reserved text calls — overnight QA 30 Dec 2026.)
    const previousEur = (monthTotalMicro - costMicroEur) / MICRO_PER_EUR;
    console.info(
      "[ai-spend]",
      JSON.stringify({
        route: input.route,
        model: input.model,
        inputTokens: input.inputTokens ?? 0,
        outputTokens: input.outputTokens ?? 0,
        costMicroEur,
        monthSpentEur: Number(monthSpentEur.toFixed(4)),
        ceilingEur,
      }),
    );
    const crossed: number[] = [];
    for (const threshold of ALERT_THRESHOLDS) {
      const lineEur = (ceilingEur * threshold) / 100;
      if (previousEur < lineEur && monthSpentEur >= lineEur) {
        const alertKey = `aevia:ai:spend:alert:${now.toISOString().slice(0, 7)}:${threshold}`;
        const first = await store.increment(alertKey, 1, 40 * 24 * 3600);
        if (first === 1) {
          crossed.push(threshold);
          await (input.alert ?? defaultAlert)({
            thresholdPercent: threshold,
            monthSpentEur: Number(monthSpentEur.toFixed(4)),
            ceilingEur,
            month: now.toISOString().slice(0, 7),
          });
        }
      }
    }
    return { costMicroEur, monthSpentEur, thresholdsCrossed: crossed };
  } catch (error) {
    console.error(
      "[ai-spend] cost recording failed; ceiling may undercount",
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}
