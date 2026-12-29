import { create } from "zustand";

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
/** fetch() for AI endpoints: glows the shell logo for the request lifetime. */
export function aiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return withAiBusy(() => fetch(input, init));
}
