import { PLANS, type PlanId } from "./billing.ts";
import { releaseAiSpendReserve, reserveAiSpend } from "./ai-spend.ts";
import { counterStore, type CounterStore } from "./shared-rate-limit.ts";

// Tier AI quota (Patch 4): monthly cap + daily fair-use sub-cap per plan
// (Free 15/5, Student 150/20, Plus 300/30), vision weight 3, shared-store
// counters (Upstash; memory fallback when unconfigured), reserve-then-
// refund so provider errors don't consume allowance.
//
// Periods are UTC calendar month/day. The spec's billing-anniversary month
// needs a billing start date per user, which does not exist until checkout
// ships; calendar month is the honest interim and resetAt is surfaced in
// the 429 body. Revisit when Stripe lands.
//
// Check order per spec is cap -> burst -> ceiling -> provider; the burst
// bucket runs in requireAiUser (api-guard) before this, and the ceiling is
// checked before incrementing quota so a ceiling 503 never burns a user's
// allowance. Both deviations favour the user, never the abuser.

export const AI_VISION_WEIGHT = 3;

export type AiReservation =
  | {
      allowed: true;
      plan: PlanId;
      cap: number;
      remaining: number;
      resetAt: string;
      duplicate: boolean;
      spendReserveMicroEur: number;
      /** Call once provider spend has been recorded against the reservation. */
      markSpendRecorded: () => void;
      /** Give the allowance back (provider error / unusable response). */
      refund: () => Promise<void>;
    }
  | {
      allowed: false;
      status: 409 | 429 | 503;
      retryAfterSeconds: number;
      body: {
        error: string;
        cap?: number;
        remaining?: number;
        resetAt?: string;
        upgradeUrl?: string;
        scope?: "month" | "day";
        plan?: PlanId;
      };
    };

function upgradeUrl() {
  return process.env.AI_UPGRADE_URL || "/settings/password";
}

function nextMonthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}
function nextDayStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

const UNAVAILABLE: AiReservation = {
  allowed: false,
  status: 503,
  retryAfterSeconds: 60,
  body: {
    error:
      "Aevia AI is temporarily unavailable. Your plan and core planning still work — please try AI again in a moment.",
  },
};

export async function reserveAiCall(input: {
  userId: string;
  plan: PlanId;
  /** Quota units: 1 for text, AI_VISION_WEIGHT for screenshot import. */
  weight?: number;
  /** Client Idempotency-Key header, if sent: retries don't double-count. */
  idempotencyKey?: string | null;
  now?: Date;
  store?: CounterStore;
}): Promise<AiReservation> {
  const now = input.now ?? new Date();
  const store = input.store ?? counterStore();
  const weight = Math.max(1, Math.floor(input.weight ?? 1));
  const plan = PLANS[input.plan];
  const monthReset = nextMonthStart(now);
  const dayReset = nextDayStart(now);
  const monthKey = `aevia:ai:quota:month:${input.userId}:${now.toISOString().slice(0, 7)}`;
  const dayKey = `aevia:ai:quota:day:${input.userId}:${now.toISOString().slice(0, 10)}`;
  const monthTtl = Math.ceil((monthReset.getTime() - now.getTime()) / 1000) + 3600;
  const dayTtl = Math.ceil((dayReset.getTime() - now.getTime()) / 1000) + 3600;

  try {
    const spend = await reserveAiSpend({ weight, now, store });
    if (!spend.allowed) {
      return {
        allowed: false,
        status: 503,
        retryAfterSeconds: spend.retryAfterSeconds,
        body: {
          error:
            spend.scope === "month"
              ? "Aevia AI has reached this month's beta budget and is paused until it resets. Your plan and core planning still work."
              : "Aevia AI has reached today's beta budget and is paused until tomorrow. Your plan and core planning still work.",
          resetAt: spend.resetAt,
          scope: spend.scope,
        },
      };
    }
    const spendReserveMicroEur = spend.reserveMicro;
    const releaseSpend = async () => { try { await releaseAiSpendReserve(spendReserveMicroEur, { now, store }); } catch { /* reservation stays counted: fail-closed */ } };

    if (input.idempotencyKey) {
      const idemKey = `aevia:ai:idem:${input.userId}:${input.idempotencyKey.slice(0, 128)}`;
      const seen = await store.increment(idemKey, 1, 600);
      if (seen > 1) {
        // Duplicate Idempotency-Key: never run the provider again uncharged.
        // Response replay is not stored, so the honest answer is 409.
        await releaseSpend();
        return {
          allowed: false,
          status: 409,
          retryAfterSeconds: 60,
          body: { error: "This AI request was already submitted. Wait for it to finish, then try a new request." },
        };
      }
    }

    const monthCount = await store.increment(monthKey, weight, monthTtl);
    if (monthCount > plan.aiMonthlyCap) {
      await releaseSpend();
      await store.decrement(monthKey, weight);
      return {
        allowed: false,
        status: 429,
        retryAfterSeconds: Math.max(1, Math.ceil((monthReset.getTime() - now.getTime()) / 1000)),
        body: {
          error: `You've used this month's AI allowance (${plan.aiMonthlyCap} calls on ${plan.name}). Core planning still works; the allowance resets on ${monthReset.toISOString().slice(0, 10)}.`,
          cap: plan.aiMonthlyCap,
          remaining: 0,
          resetAt: monthReset.toISOString(),
          upgradeUrl: upgradeUrl(),
          scope: "month",
          plan: input.plan,
        },
      };
    }

    const dayCount = await store.increment(dayKey, weight, dayTtl);
    if (dayCount > plan.aiDailySubCap) {
      await releaseSpend();
      await store.decrement(dayKey, weight);
      await store.decrement(monthKey, weight);
      return {
        allowed: false,
        status: 429,
        retryAfterSeconds: Math.max(1, Math.ceil((dayReset.getTime() - now.getTime()) / 1000)),
        body: {
          error: `You've reached today's fair-use AI limit (${plan.aiDailySubCap} calls on ${plan.name}). Core planning still works; it resets tomorrow.`,
          cap: plan.aiDailySubCap,
          remaining: 0,
          resetAt: dayReset.toISOString(),
          upgradeUrl: upgradeUrl(),
          scope: "day",
          plan: input.plan,
        },
      };
    }

    let refunded = false;
    let spendRecorded = false;
    return {
      allowed: true,
      plan: input.plan,
      cap: plan.aiMonthlyCap,
      remaining: Math.max(0, plan.aiMonthlyCap - monthCount),
      resetAt: monthReset.toISOString(),
      duplicate: false,
      spendReserveMicroEur,
      markSpendRecorded: () => { spendRecorded = true; },
      refund: async () => {
        if (refunded) return;
        refunded = true;
        try {
          await store.decrement(monthKey, weight);
          await store.decrement(dayKey, weight);
          if (!spendRecorded) await releaseSpend();
        } catch {
          console.warn("[ai-quota] refund failed; allowance may undercount by", weight);
        }
      },
    };
  } catch {
    // Shared store configured but unreachable: fail closed for AI (spec).
    return UNAVAILABLE;
  }
}
