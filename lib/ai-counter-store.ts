import { analyticsAdmin } from "./analytics-server.ts";
import {
  counterStore,
  createMemoryCounterStore,
  type CounterStore,
} from "./shared-rate-limit.ts";

// Supabase-backed CounterStore (migration 202612300008): the same
// atomic increment/decrement/get contract as the Upstash and memory
// stores, but the counters live in Postgres (public.ai_counter_store)
// behind service-role-only RPCs, so they are global across every
// serverless instance. This is the enforcement store for AI quota and
// the EUR 50 spend ceiling (lib/ai-quota.ts, lib/ai-spend.ts).
//
// Failure policy is fail-closed, inherited from the callers: every RPC
// error throws, and reserveAiCall turns that into a 503. There is no
// silent fallback to per-instance memory — that fallback is what made
// every cap multiply by instance count during the 30 Dec outage
// bridge. The memory store remains reachable only as the explicit
// local/dev default when nothing shared is configured, and in
// production only behind AI_ALLOW_MEMORY_COUNTERS=true (the gate in
// lib/ai-quota.ts checks `store.shared`).

/** Minimal shape of the Supabase service-role client used here. */
export type CounterRpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>;
};

export function createSupabaseCounterStore(client: CounterRpcClient): CounterStore {
  const call = async (fn: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(fn, args);
    if (error) {
      throw new Error(
        `ai_counter_store RPC ${fn} failed: ${
          error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? "unknown error")
        }`,
      );
    }
    return data;
  };
  return {
    shared: true,
    async increment(key, amount, ttlSeconds) {
      const value = await call("ai_counter_increment", {
        p_key: key,
        p_amount: amount,
        p_ttl_seconds: Math.max(0, Math.floor(ttlSeconds)),
      });
      return Number(value ?? 0);
    },
    async decrement(key, amount) {
      await call("ai_counter_decrement", { p_key: key, p_amount: amount });
    },
    async get(key) {
      const value = await call("ai_counter_get", { p_key: key });
      return value === null || value === undefined ? null : Number(value);
    },
  };
}

let cachedDbStore: CounterStore | null | undefined;

/**
 * The process-wide DB store, or null when the service-role client is
 * not configured (NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
 * unset — local dev without a project). Cached: the underlying client
 * is stateless, and every instance must hit the same table anyway.
 */
export function supabaseCounterStore(): CounterStore | null {
  if (cachedDbStore !== undefined) return cachedDbStore;
  const admin = analyticsAdmin();
  cachedDbStore = admin
    ? createSupabaseCounterStore(admin as unknown as CounterRpcClient)
    : null;
  return cachedDbStore;
}

/**
 * Default enforcement store for AI quota/spend. Selection order:
 *   1. AI_COUNTER_STORE=memory — explicit local/dev escape hatch.
 *   2. Upstash, when configured (unchanged legacy behaviour).
 *   3. Supabase DB store, when the service-role client is configured.
 *   4. Per-instance memory (local/dev; production use stays gated by
 *      AI_ALLOW_MEMORY_COUNTERS in lib/ai-quota.ts).
 */
export function defaultAiCounterStore(): CounterStore {
  if (process.env.AI_COUNTER_STORE === "memory") {
    const base = counterStore();
    return base.shared ? createMemoryCounterStore() : base;
  }
  const base = counterStore();
  if (base.shared) return base;
  return supabaseCounterStore() ?? base;
}
