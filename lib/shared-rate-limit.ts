import { checkRateLimit } from "./rate-limit.ts";

// Shared counters/limiter via Upstash Redis REST when configured; in-memory
// fallback for local/single-instance runs. Production multi-instance MUST
// set UPSTASH_REDIS_REST_URL/TOKEN (see LAUNCH_CHECKLIST) — without them
// every cap in this file is per-instance and multiplies by instance count.
//
// Failure policy (spec: fail closed for AI, open for deterministic core):
// - Upstash unconfigured -> memory fallback (local dev keeps working).
// - Upstash configured but erroring -> counter operations throw; AI callers
//   turn that into a 503. The per-minute limiter only falls back to memory
//   when the caller does not pass failClosed.

export type CounterStore = {
  /** Atomically add `amount`; sets TTL only when the key is first created. */
  increment(key: string, amount: number, ttlSeconds: number): Promise<number>;
  /** Atomically subtract `amount`, floored at 0. Best-effort. */
  decrement(key: string, amount: number): Promise<void>;
  get(key: string): Promise<number | null>;
  readonly shared: boolean;
};

export function createMemoryCounterStore(now: () => number = Date.now): CounterStore {
  const counters = new Map<string, { value: number; resetAt: number }>();
  const live = (key: string) => {
    const current = counters.get(key);
    if (!current || current.resetAt <= now()) {
      counters.delete(key);
      return undefined;
    }
    return current;
  };
  return {
    shared: false,
    async increment(key, amount, ttlSeconds) {
      if (counters.size > 10_000) {
        for (const [k, v] of counters) if (v.resetAt <= now()) counters.delete(k);
      }
      const current = live(key);
      if (!current) {
        counters.set(key, { value: amount, resetAt: now() + ttlSeconds * 1000 });
        return amount;
      }
      current.value += amount;
      return current.value;
    },
    async decrement(key, amount) {
      const current = live(key);
      if (current) current.value = Math.max(0, current.value - amount);
    },
    async get(key) {
      return live(key)?.value ?? null;
    },
  };
}

const memoryStore = createMemoryCounterStore();

function upstashConfig() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function upstashPipeline(commands: Array<Array<string | number>>): Promise<unknown[]> {
  const config = upstashConfig();
  if (!config) throw new Error("Upstash is not configured.");
  const res = await fetch(`${config.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`Upstash pipeline failed (${res.status}).`);
  const data = (await res.json()) as Array<{ result?: unknown; error?: string }>;
  if (!Array.isArray(data) || data.some((entry) => entry?.error)) {
    throw new Error("Upstash pipeline returned an error.");
  }
  return data.map((entry) => entry.result);
}

const upstashStore: CounterStore = {
  shared: true,
  async increment(key, amount, ttlSeconds) {
    const [value, ttl] = await upstashPipeline([
      ["INCRBY", key, amount],
      ["TTL", key],
    ]);
    const count = Number(value ?? 0);
    // EXPIRE only on first creation (or if a previous EXPIRE was lost, TTL
    // -1). Re-expiring on every request would keep an abuser's bucket alive
    // forever and make retry-after meaningless.
    if (count === amount || Number(ttl) === -1) {
      await upstashPipeline([["EXPIRE", key, ttlSeconds]]);
    }
    return count;
  },
  async decrement(key, amount) {
    const [value] = await upstashPipeline([["INCRBY", key, -amount]]);
    if (Number(value ?? 0) < 0) {
      // Refund raced past expiry; never leave a negative balance that would
      // grant extra allowance. KEEPTTL preserves the window.
      await upstashPipeline([["SET", key, 0, "KEEPTTL"]]);
    }
  },
  async get(key) {
    const [value] = await upstashPipeline([["GET", key]]);
    return value === null || value === undefined ? null : Number(value);
  },
};

/** The process-wide store: Upstash when configured, memory otherwise. */
export function counterStore(): CounterStore {
  return upstashConfig() ? upstashStore : memoryStore;
}

export async function checkSharedRateLimit(
  key: string,
  limit: number,
  windowMs: number,
  options: { failClosed?: boolean } = {},
) {
  if (!upstashConfig()) return { ...checkRateLimit(key, limit, windowMs), shared: false };
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));
  const bucket = `aevia:rl:${key}:${Math.floor(Date.now() / windowMs)}`;
  try {
    const [value, ttl] = await upstashPipeline([
      ["INCR", bucket],
      ["TTL", bucket],
    ]);
    const count = Number(value ?? 0);
    if (count === 1 || Number(ttl) === -1) {
      await upstashPipeline([["EXPIRE", bucket, windowSec]]);
    }
    const retryAfterSeconds =
      count > limit ? (Number(ttl) > 0 ? Number(ttl) : windowSec) : 0;
    return {
      allowed: count <= limit,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds,
      shared: true,
    };
  } catch {
    if (options.failClosed) {
      // AI routes: a broken shared limiter must not become an open tap.
      return { allowed: false, remaining: 0, retryAfterSeconds: windowSec, shared: true };
    }
    return { ...checkRateLimit(key, limit, windowMs), shared: false };
  }
}
