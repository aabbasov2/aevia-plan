import { createHash } from "node:crypto";
import { PLANS, type PlanId } from "./billing.ts";
import { releaseAiSpendReserve, reserveAiSpend } from "./ai-spend.ts";
import { type CounterStore } from "./shared-rate-limit.ts";
import { defaultAiCounterStore } from "./ai-counter-store.ts";

/**
 * Server-side idempotency store key for one AI request (wave-3, QA AI
 * cluster). The full client key is SHA-256 hashed together with an
 * explicit scope (route + request-body hash, supplied by the route)
 * instead of being truncated to 128 chars: two distinct keys sharing
 * a 128-char prefix used to collide into a false 409, and the same
 * raw key replayed against a different route/body used to collide
 * into a false duplicate. Callers that pass no scope rely on the
 * client key itself embedding the route+body fingerprint
 * (lib/ai-idempotency.ts aiPayloadFingerprint), which the hash
 * preserves in full.
 */
export function scopedAiIdempotencyKey(
  owner: string,
  idempotencyKey: string,
  scope?: string | null,
): string {
  const digest = createHash("sha256")
    .update(scope ?? "")
    .update("\0")
    .update(idempotencyKey)
    .digest("hex");
  return `aevia:ai:idem:${owner}:${digest}`;
}

// Tier AI quota (Patch 4): monthly cap + daily fair-use sub-cap per plan
// (Free 15/5, Student 150/20, Plus 300/30), vision weight 3, shared-store
// counters (Supabase DB store via lib/ai-counter-store.ts, migration
// 202612300008; Upstash when configured; memory fallback when neither
// is), reserve-then-refund so provider errors don't consume allowance.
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

/**
 * Refund budget: max quota units refunded per account per UTC day
 * (env AI_MAX_REFUNDS_PER_DAY, default 10). Without it, prompts that
 * reliably produce unusable output loop forever — quota refunded every
 * time, provider spend burned until the €50 ceiling dies for everyone
 * (inventory 11 free-burn loop). Past the budget the charge stands;
 * legitimate provider outages still refund the first 10 units/day.
 */
export function maxRefundsPerDay() {
  const parsed = Number(process.env.AI_MAX_REFUNDS_PER_DAY);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 10;
}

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
  return process.env.AI_UPGRADE_URL || "/membership";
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
  /**
   * Route + request-body hash scoping the idempotency key (see
   * scopedAiIdempotencyKey). Routes should always pass it.
   */
  idempotencyScope?: string | null;
  now?: Date;
  store?: CounterStore;
}): Promise<AiReservation> {
  const now = input.now ?? new Date();
  const store = input.store ?? defaultAiCounterStore();
  // Weight 0 is a real case (fair-use import bucket, §8 of the syllabus
  // plan): the call still reserves spend against the global ceiling and
  // still honours idempotency, but draws nothing from the user's AI
  // allowance — neither the monthly cap nor the daily sub-cap.
  const weight = Math.max(0, Math.floor(input.weight ?? 1));
  const plan = PLANS[input.plan];
  const monthReset = nextMonthStart(now);
  const dayReset = nextDayStart(now);
  const monthKey = `aevia:ai:quota:month:${input.userId}:${now.toISOString().slice(0, 7)}`;
  const dayKey = `aevia:ai:quota:day:${input.userId}:${now.toISOString().slice(0, 10)}`;
  const monthTtl = Math.ceil((monthReset.getTime() - now.getTime()) / 1000) + 3600;
  const dayTtl = Math.ceil((dayReset.getTime() - now.getTime()) / 1000) + 3600;

  // Fail closed in production without a shared store: per-instance
  // memory counters multiply every cap (quota, ceiling, idempotency)
  // by instance count. Local/dev keeps the memory fallback. The
  // Supabase DB store (migration 202612300008) is shared, so this gate
  // passes whenever it or Upstash is configured.
  // Emergency opt-out (30 Dec 2026, memory bridge): if no shared store
  // is provisioned, AI_ALLOW_MEMORY_COUNTERS=true restores AI on
  // per-instance counters instead of taking every AI route down. Caps
  // still apply per instance; remove the flag once a shared store
  // (DB or Upstash) is live — it is a bridge, not a mode.
  if (
    process.env.NODE_ENV === "production" &&
    !store.shared &&
    process.env.AI_ALLOW_MEMORY_COUNTERS !== "true"
  ) return UNAVAILABLE;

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
              ? "Aevia AI has reached this month's overall fair-use budget and is paused until it resets — this can happen even if your own allowance remains. Your plan and core planning still work."
              : "Aevia AI has reached today's overall fair-use budget and is paused until tomorrow — this can happen even if your own allowance remains. Your plan and core planning still work.",
          resetAt: spend.resetAt,
          scope: spend.scope === "month" ? "month" : "day",
        },
      };
    }
    const spendReserveMicroEur = spend.reserveMicro;
    const releaseSpend = async () => { try { await releaseAiSpendReserve(spendReserveMicroEur, { now, store }); } catch { /* reservation stays counted: fail-closed */ } };

    const idemKey = input.idempotencyKey
      ? scopedAiIdempotencyKey(input.userId, input.idempotencyKey, input.idempotencyScope)
      : null;
    // Release the key whenever this attempt does not consume quota
    // (cap rejection or refund): a retry with the same stable key must
    // be allowed to run, not 409 for the key's whole 10-minute TTL.
    const releaseIdem = async () => {
      if (!idemKey) return;
      try {
        const seen = (await store.get(idemKey)) ?? 0;
        if (seen > 0) await store.decrement(idemKey, seen);
      } catch { /* key expires on its own; fail-closed meanwhile */ }
    };
    if (idemKey) {
      const seen = await store.increment(idemKey, 1, 600);
      if (seen > 1) {
        // Duplicate Idempotency-Key: never run the provider again uncharged.
        // Response replay is not stored, so the honest answer is 409.
        await releaseSpend();
        return {
          allowed: false,
          status: 409,
          retryAfterSeconds: 10,
          body: { error: "This AI request was already submitted. Wait for it to finish, then try a new request." },
        };
      }
    }

    let monthCount = 0;
    if (weight > 0) {
      monthCount = await store.increment(monthKey, weight, monthTtl);
    } else {
      monthCount = (await store.get(monthKey)) ?? 0;
    }
    if (weight > 0 && monthCount > plan.aiMonthlyCap) {
      await releaseSpend();
      await releaseIdem();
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

    const dayCount = weight > 0 ? await store.increment(dayKey, weight, dayTtl) : 0;
    if (weight > 0 && dayCount > plan.aiDailySubCap) {
      await releaseSpend();
      await releaseIdem();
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
          // Refund budget (free-burn loop guard): only the units still
          // inside today's budget come back. monthKey/dayKey are the
          // reservation's own period keys, so a refund after midnight
          // never decrements the new period's counters.
          const refundKey = `aevia:ai:refunds:day:${input.userId}:${now.toISOString().slice(0, 10)}`;
          const refundedToday = await store.increment(refundKey, weight, dayTtl);
          const refundable = Math.max(0, Math.min(weight, maxRefundsPerDay() - (refundedToday - weight)));
          if (refundable > 0) {
            await store.decrement(monthKey, refundable);
            await store.decrement(dayKey, refundable);
          } else {
            console.warn("[ai-quota] refund budget exhausted; charge stands for", input.userId);
          }
          await releaseIdem();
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

export type AnonAiReservation =
  | {
      allowed: true;
      /** False when counters are per-instance memory (local/dev only). */
      shared: boolean;
      /**
       * Give back the IP quota unit and the dedupe key. Call on every
       * non-success outcome (provider error, unusable output, spend
       * denial) so an anonymous retry after a failure is not burned
       * twice — the signed-in path releases its idempotency key on
       * refund the same way. Idempotent; never call on success.
       */
      release: () => Promise<void>;
    }
  | {
      allowed: false;
      shared: boolean;
      /** True when the denial is a duplicate/in-flight dedupe hit. */
      duplicate: boolean;
      retryAfterSeconds: number;
    };

/**
 * Anonymous AI attempt reservation (wave-3, QA AI cluster): per-IP
 * daily quota + optional Idempotency-Key dedupe in the shared counter
 * store, replacing the estimate route's fire-and-forget rate-limit
 * checks, which could never be released — an anon provider failure
 * burned the IP's 3/day quota and its dedupe key, so the honest
 * retry was denied while a fresh IP sailed through. Dedupe is checked
 * first so a duplicate never burns IP quota; an IP-quota denial
 * releases the dedupe key again, mirroring reserveAiCall.
 */
export async function reserveAnonAiAttempt(input: {
  ip: string;
  /** Per-IP attempts per UTC day. */
  limit?: number;
  idempotencyKey?: string | null;
  /** Route + body hash scoping the dedupe key. */
  idempotencyScope?: string | null;
  now?: Date;
  store?: CounterStore;
}): Promise<AnonAiReservation> {
  const now = input.now ?? new Date();
  const store = input.store ?? defaultAiCounterStore();
  const shared = store.shared;
  const limit = Math.max(1, Math.floor(input.limit ?? 3));
  const day = now.toISOString().slice(0, 10);
  const ipKey = `aevia:ai:anon:day:${input.ip}:${day}`;
  const ipTtl = Math.ceil((nextDayStart(now).getTime() - now.getTime()) / 1000) + 3600;
  const dedupeKey = input.idempotencyKey
    ? scopedAiIdempotencyKey(`anon:${input.ip}`, input.idempotencyKey, input.idempotencyScope)
    : null;

  // Same fail-closed rule as reserveAiCall: per-instance counters in
  // production would multiply the anon allowance by instance count.
  if (process.env.NODE_ENV === "production" && !shared) {
    return { allowed: false, shared, duplicate: false, retryAfterSeconds: 60 };
  }

  const releaseKey = async (key: string, amount: number) => {
    try {
      const seen = (await store.get(key)) ?? 0;
      if (seen > 0) await store.decrement(key, Math.min(amount, seen));
    } catch { /* key expires on its own; fail-closed meanwhile */ }
  };

  try {
    if (dedupeKey) {
      const seen = await store.increment(dedupeKey, 1, 600);
      if (seen > 1) {
        return { allowed: false, shared, duplicate: true, retryAfterSeconds: 10 };
      }
    }
    const count = await store.increment(ipKey, 1, ipTtl);
    if (count > limit) {
      await releaseKey(ipKey, 1);
      if (dedupeKey) await releaseKey(dedupeKey, 1);
      return {
        allowed: false,
        shared,
        duplicate: false,
        retryAfterSeconds: Math.max(1, Math.ceil((nextDayStart(now).getTime() - now.getTime()) / 1000)),
      };
    }
    let released = false;
    return {
      allowed: true,
      shared,
      release: async () => {
        if (released) return;
        released = true;
        await releaseKey(ipKey, 1);
        if (dedupeKey) await releaseKey(dedupeKey, 1);
      },
    };
  } catch {
    // Shared store unreachable: fail closed for AI (spec).
    return { allowed: false, shared, duplicate: false, retryAfterSeconds: 60 };
  }
}

// --- Import fair-use bucket (syllabus plan §8, settled 1 Jan 2027) ---------
//
// Syllabus AND rota imports — file or photo/screenshot, one pipeline,
// one bucket — are NOT counted against AI credits inside a generous
// per-semester fair-use cap (Free 25 / Student 75 / Plus 100). Past the
// cap an import falls back to today's behaviour exactly: AI_VISION_WEIGHT
// against the normal AI allowance (the cost valve). Either way the
// provider spend is real, so the €50/mo global ceiling is reserved and
// recorded identically on both paths — a ceiling trip blocks imports
// too. Public framing is "not metered"; the caps are an abuse bound,
// not a product limit a normal student can reach (5–8 courses/semester
// ≈ 15–25 imports including retries).

export const IMPORT_FAIR_USE_CAPS: Record<PlanId, number> = {
  free: 25,
  student: 75,
  plus: 100,
};

export const IMPORT_SEMESTER_MONTHS = 6;

function addMonthsUtc(date: Date, months: number): Date {
  const day = date.getUTCDate();
  const target = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  target.setUTCHours(date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds());
  return target;
}

/**
 * Rolling 6-month semester windows anchored to account creation
 * (plan §8: zero new data, deterministic, and at 25/75/100 the
 * generosity makes academic-calendar misalignment harmless).
 * Window N = [created + 6N months, created + 6(N+1) months).
 */
export function importSemesterWindow(
  accountCreatedAt: string | undefined,
  now = new Date(),
): { index: number; start: Date; end: Date } {
  const parsed = accountCreatedAt ? new Date(accountCreatedAt) : null;
  const anchor = parsed && Number.isFinite(parsed.getTime()) && parsed.getTime() <= now.getTime() ? parsed : now;
  let index = 0;
  while (addMonthsUtc(anchor, IMPORT_SEMESTER_MONTHS * (index + 1)).getTime() <= now.getTime()) index += 1;
  return {
    index,
    start: addMonthsUtc(anchor, IMPORT_SEMESTER_MONTHS * index),
    end: addMonthsUtc(anchor, IMPORT_SEMESTER_MONTHS * (index + 1)),
  };
}

export type ImportReservation = AiReservation & {
  /** Which bucket paid: the fair-use import bucket or AI credits. */
  bucket: "fair-use" | "ai-credits";
  /** Imports used in the current semester window, this one included. */
  importsUsed: number;
  importsCap: number;
  /** Units the caller must record in the usage ledger (0 in-bucket). */
  ledgerUnits: number;
};

/**
 * Reserve one import (either pipeline) under the §8 model. The import
 * counter is incremented FIRST (the increment is the check, so
 * concurrent imports cannot both slip under the cap); a denied or
 * refunded reservation gives the slot back, mirroring reserveAiCall's
 * refund symmetry — an unusable extraction refunds whichever bucket
 * paid.
 */
export async function reserveImportCall(input: {
  userId: string;
  plan: PlanId;
  accountCreatedAt?: string;
  idempotencyKey?: string | null;
  idempotencyScope?: string | null;
  now?: Date;
  store?: CounterStore;
}): Promise<ImportReservation> {
  const now = input.now ?? new Date();
  const store = input.store ?? defaultAiCounterStore();
  const cap = IMPORT_FAIR_USE_CAPS[input.plan];
  const window = importSemesterWindow(input.accountCreatedAt, now);
  const importKey = `aevia:ai:imports:${input.userId}:${window.index}`;
  const importTtl = Math.max(60, Math.ceil((window.end.getTime() - now.getTime()) / 1000)) + 3600;

  let importsUsed = Number.POSITIVE_INFINITY;
  try {
    importsUsed = await store.increment(importKey, 1, importTtl);
  } catch {
    // Store unreachable: fall through to the credit path, whose own
    // fail-closed gate returns the honest 503.
  }
  const inBucket = importsUsed <= cap;
  const releaseImportSlot = async () => {
    if (!inBucket) return;
    try { await store.decrement(importKey, 1); } catch { /* counter expires with the window */ }
  };

  const inner = await reserveAiCall({
    userId: input.userId,
    plan: input.plan,
    weight: inBucket ? 0 : AI_VISION_WEIGHT,
    idempotencyKey: input.idempotencyKey,
    idempotencyScope: input.idempotencyScope,
    now,
    store,
  });
  if (!inner.allowed) {
    await releaseImportSlot();
    return { ...inner, bucket: inBucket ? "fair-use" : "ai-credits", importsUsed: Math.min(importsUsed, cap), importsCap: cap, ledgerUnits: 0 };
  }
  let refunded = false;
  return {
    ...inner,
    bucket: inBucket ? "fair-use" : "ai-credits",
    importsUsed: inBucket ? importsUsed : cap,
    importsCap: cap,
    ledgerUnits: inBucket ? 0 : AI_VISION_WEIGHT,
    refund: async () => {
      if (refunded) return;
      refunded = true;
      await inner.refund();
      await releaseImportSlot();
    },
  };
}
