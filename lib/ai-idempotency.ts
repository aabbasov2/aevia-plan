// Stable client idempotency keys for AI calls (inventory 26).
//
// One user action = one key: double-clicks and retries of the same
// payload reuse the key, so the server 409s the duplicate instead of
// charging twice. A new payload is a new action (new key), and once an
// action succeeds, deliberately repeating the identical payload is a
// new action too (generation bump) — the old onboarding client sent
// `estimate-${Date.now()}`, unique per click, which defeated the
// server dedupe entirely; other clients sent no key at all.

function hashPayload(value: string): string {
  // cyrb53: deterministic, dependency-free, good enough for a dedupe
  // fingerprint (not a security boundary — the server scopes keys by
  // account/IP).
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36) + (h1 >>> 0).toString(36);
}

export function aiPayloadFingerprint(scope: string, body: string): string {
  return `${scope}:${hashPayload(body)}`;
}

type IntentState = { key: string; generation: number; completed: boolean };

/**
 * Only a 2xx completes an intent. In particular a 409 (duplicate /
 * in-flight, incl. the estimate route's 409-with-fallback-body) must
 * NOT complete it, or the next identical click mints a fresh key and
 * can charge again while the original runs (QA P1 #8). A response the
 * server explicitly flags as a duplicate (X-Aevia-Duplicate header /
 * `duplicate: true` body) never completes the intent either, whatever
 * its status — the client/server contract is that a duplicate flag
 * outranks the status code, so a future route cannot reintroduce the
 * masked-200 bug by accident.
 */
export function shouldCompleteIntent(status: number, duplicate = false): boolean {
  if (duplicate) return false;
  return status >= 200 && status < 300;
}

/** Response header the server sets on duplicate/in-flight responses. */
export const DUPLICATE_RESPONSE_HEADER = "x-aevia-duplicate";

export function isDuplicateResponse(response: {
  status: number;
  headers: { get(name: string): string | null };
}): boolean {
  return response.status === 409 || response.headers.get(DUPLICATE_RESPONSE_HEADER) === "true";
}

export class AiIntentKeys {
  private intents = new Map<string, IntentState>();

  /** Key for this action; identical in-flight/failed retries reuse it. */
  keyFor(scope: string, body: string): string {
    const fingerprint = aiPayloadFingerprint(scope, body);
    const existing = this.intents.get(fingerprint);
    if (existing && !existing.completed) return existing.key;
    const generation = (existing?.generation ?? 0) + 1;
    const key = `${fingerprint}:${generation}`;
    this.intents.set(fingerprint, { key, generation, completed: false });
    // Bound memory in a long-lived tab.
    if (this.intents.size > 200) {
      const oldest = this.intents.keys().next().value;
      if (oldest) this.intents.delete(oldest);
    }
    return key;
  }

  /**
   * Record the outcome. Success (2xx) completes the action: the next
   * identical payload is a fresh action with a fresh key. Failure —
   * including 409 (original still running or already charged) — keeps
   * the key, so a retry can never become a second charge; after a
   * server-side refund the key is released and the same retry works.
   */
  markOutcome(scope: string, body: string, status: number, duplicate = false): void {
    const fingerprint = aiPayloadFingerprint(scope, body);
    const existing = this.intents.get(fingerprint);
    if (!existing) return;
    if (shouldCompleteIntent(status, duplicate)) existing.completed = true;
  }
}
