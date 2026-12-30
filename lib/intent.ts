// First-intent carry (Patch 1A): the task a visitor typed before signup
// survives into onboarding exactly once. JSON, 24h expiry, legacy
// bare-string back-compat. Intent text is user content: never analytics.
export type FirstIntent = {
  v: 1; title: string; durationMinutes?: number; deadline?: string;
  sessionMinutes?: number; confidence?: number; rationale?: string; estimateSource?: "ai" | "fallback";
  source: "trial" | "signup"; createdAt: number;
  /** Aevia user this intent belongs to, bound at signup/first claim.
   * A bound intent is never read by a different account (QA P1 #3). */
  ownerId?: string;
};
export const INTENT_KEY = "aevia-first-intent";
export const INTENT_TTL_MS = 24 * 60 * 60 * 1000;
type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
function session(): StorageLike | null {
  try { return typeof sessionStorage !== "undefined" ? sessionStorage : null; } catch { return null; }
}
export function makeIntent(title: string, source: FirstIntent["source"] = "signup", extra: Partial<FirstIntent> = {}, now = Date.now()): FirstIntent | null {
  const clean = title.trim().slice(0, 200);
  if (!clean) return null;
  return { v: 1, title: clean, source, createdAt: now,
    ...(extra.durationMinutes && extra.durationMinutes > 0 ? { durationMinutes: Math.round(extra.durationMinutes) } : {}),
    ...(extra.deadline ? { deadline: extra.deadline } : {}),
    ...(extra.sessionMinutes ? { sessionMinutes: Math.round(extra.sessionMinutes) } : {}),
    ...(typeof extra.confidence === "number" ? { confidence: extra.confidence } : {}),
    ...(extra.rationale ? { rationale: extra.rationale.slice(0, 240) } : {}),
    ...(extra.estimateSource ? { estimateSource: extra.estimateSource } : {}) };
}
export function saveIntent(intent: FirstIntent, storage: StorageLike | null = session()): void {
  try { storage?.setItem(INTENT_KEY, JSON.stringify(intent)); } catch { /* private mode */ }
}
export function parseIntent(raw: unknown, now = Date.now()): FirstIntent | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (!trimmed.startsWith("{")) return makeIntent(trimmed, "signup", {}, now); // legacy bare string
    try { return parseIntent(JSON.parse(trimmed), now); } catch { return null; }
  }
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (o.v !== 1 || typeof o.title !== "string" || !o.title.trim()) return null;
  if (typeof o.createdAt !== "number" || now - o.createdAt > INTENT_TTL_MS || o.createdAt > now + 60_000) return null;
  return { v: 1, title: o.title.trim().slice(0, 200),
    source: o.source === "trial" ? "trial" : "signup", createdAt: o.createdAt,
    ...(typeof o.ownerId === "string" && o.ownerId ? { ownerId: o.ownerId } : {}),
    ...(typeof o.durationMinutes === "number" && o.durationMinutes > 0 ? { durationMinutes: Math.round(o.durationMinutes) } : {}),
    ...(typeof o.deadline === "string" && o.deadline ? { deadline: o.deadline } : {}),
    ...(typeof o.sessionMinutes === "number" && o.sessionMinutes > 0 ? { sessionMinutes: Math.round(o.sessionMinutes) } : {}),
    ...(typeof o.confidence === "number" ? { confidence: o.confidence } : {}),
    ...(typeof o.rationale === "string" && o.rationale ? { rationale: o.rationale.slice(0, 240) } : {}),
    ...(o.estimateSource === "ai" || o.estimateSource === "fallback" ? { estimateSource: o.estimateSource } : {}) };
}
export function readIntent(now = Date.now(), storage: StorageLike | null = session()): FirstIntent | null {
  let raw: string | null = null;
  try { raw = storage?.getItem(INTENT_KEY) ?? null; } catch { return null; }
  if (!raw) return null;
  const intent = parseIntent(raw, now);
  if (!intent) clearIntent(storage); // malformed/expired: silent skip + clear
  return intent;
}
export function clearIntent(storage: StorageLike | null = session()): void {
  try { storage?.removeItem(INTENT_KEY); } catch { /* ignore */ }
}

/** Bind a stored intent to the account that just signed up. */
export function bindIntentToUser(
  userId: string,
  storage: StorageLike | null = session(),
): FirstIntent | null {
  const intent = readIntent(Date.now(), storage);
  if (!intent || !userId) return intent;
  if (intent.ownerId && intent.ownerId !== userId) {
    clearIntent(storage);
    return null;
  }
  const bound = { ...intent, ownerId: userId };
  saveIntent(bound, storage);
  return bound;
}

/**
 * Read the intent for a specific account (onboarding). An intent bound
 * to a different account is deleted unread — a previous visitor's task
 * must never prefill the next account on a shared browser (QA P1 #3).
 * An unbound intent (typed pre-signup in this tab session) is claimed
 * by this account so a later account switch cannot read it.
 */
export function claimIntentForUser(
  userId: string | null,
  now = Date.now(),
  storage: StorageLike | null = session(),
): FirstIntent | null {
  const intent = readIntent(now, storage);
  if (!intent) return null;
  if (!userId) return intent;
  if (intent.ownerId && intent.ownerId !== userId) {
    clearIntent(storage);
    return null;
  }
  if (!intent.ownerId) saveIntent({ ...intent, ownerId: userId }, storage);
  return { ...intent, ownerId: userId };
}
