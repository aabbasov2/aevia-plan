import { create } from "zustand";
import { AiIntentKeys, isDuplicateResponse } from "./ai-idempotency.ts";

// Global, non-persisted AI busy state (Patch 5). Deliberately NOT in
// lib/store.ts: that store persists, so a reload mid-request would
// resurrect a permanently glowing logo. Refcount, not boolean, so
// overlapping requests keep glowing until the last one finishes.
type AiBusyState = { count: number; begin: () => void; end: () => void };
export const useAiBusy = create<AiBusyState>((set) => ({
  count: 0,
  begin: () => set((s) => ({ count: s.count + 1 })),
  end: () => set((s) => ({ count: Math.max(0, s.count - 1) })),
}));
export async function withAiBusy<T>(fn: () => Promise<T>): Promise<T> {
  useAiBusy.getState().begin();
  try { return await fn(); } finally { useAiBusy.getState().end(); }
}
const intentKeys = new AiIntentKeys();

/**
 * fetch() for AI endpoints: glows the shell logo for the request
 * lifetime and attaches a stable Idempotency-Key per user action
 * (same payload retry/double-click reuses the key; the server 409s
 * the duplicate instead of charging twice). A caller-supplied key is
 * respected. On 409 the response is returned as-is — callers surface
 * the server's "already submitted" message; we never auto-retry with
 * a fresh key, which could double-charge a still-running original.
 */
export function aiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
  const body = typeof init?.body === "string" ? init.body : null;
  const headers = new Headers(init?.headers);
  let key: string | null = null;
  if (body !== null && !headers.has("Idempotency-Key")) {
    key = intentKeys.keyFor(url, body);
    headers.set("Idempotency-Key", key);
  }
  return withAiBusy(async () => {
    const response = await fetch(input, { ...init, headers });
    // Duplicate contract (QA P1 #8): a duplicate/in-flight response —
    // 409 status or the X-Aevia-Duplicate header — never completes
    // the intent, so the next identical click reuses this key instead
    // of minting a fresh one that could charge again.
    if (key && body !== null) {
      intentKeys.markOutcome(url, body, response.status, isDuplicateResponse(response));
    }
    return response;
  });
}
