// Patch 3A/3B helpers, pure and unit-tested.
export const REAUTH_MAX_AGE_SECONDS = 10 * 60;
/** Recent-auth check from verified JWT claims: latest AMR timestamp. */
export function hasRecentAuth(claims: Record<string, unknown> | null | undefined, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!claims) return false;
  const amr = claims.amr;
  let latest = 0;
  if (Array.isArray(amr)) {
    for (const entry of amr) {
      if (entry && typeof entry === "object" && typeof (entry as { timestamp?: unknown }).timestamp === "number") {
        latest = Math.max(latest, (entry as { timestamp: number }).timestamp);
      }
    }
  }
  if (!latest && typeof claims.auth_time === "number") latest = claims.auth_time;
  if (!latest) return false; // fail closed: no auth timestamp, no deletion
  return nowSeconds - latest <= REAUTH_MAX_AGE_SECONDS && latest <= nowSeconds + 60;
}
/** Google revoke: retry once on transient failure. invalid_token means the
 * grant is already gone at Google, so it counts as revoked — otherwise a
 * stale token would trap account deletion forever. Other failures are
 * reported to the caller, which still deletes Aevia data and tells the
 * user to remove access at myaccount.google.com/permissions. */
export async function revokeGoogleToken(
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ ok: true } | { ok: false; status: number | null }> {
  let lastStatus: number | null = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchFn("https://oauth2.googleapis.com/revoke", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
        signal: AbortSignal.timeout(10_000),
      });
      if (res.ok) return { ok: true };
      lastStatus = res.status;
      if (res.status === 400) {
        const body = await res.json().catch(() => null);
        if (body?.error === "invalid_token") return { ok: true };
      }
    } catch {
      lastStatus = null;
    }
  }
  return { ok: false, status: lastStatus };
}
export const DELETE_TABLES = [
  "assistant_messages", "alpha_feedback", "captured_distractions", "focus_sessions",
  "inbox_items", "thoughts", "calendar_events", "commitments", "tasks",
  "product_events", "ai_usage_counters", "student_verifications", "billing_customers",
  "google_calendar_connections", "user_preferences",
] as const;
