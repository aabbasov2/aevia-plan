// Private-launch gate — PUBLIC side (Aziz's order, 2 Jan 2027).
//
// Non-secret switches and constants for the launch gate. This module
// contains NO secrets and may be imported by client components; the
// access token and cookie validation live in lib/private-gate.ts, which
// is server-only.

/**
 * Query flag the gate puts on the bounce target (/?bounced=1). The
 * landing page renders the slim private-launch notice line only when it
 * is present (variant B, Aziz's pick 2 Jan 2027) — a direct visit never
 * carries it and never sees the notice.
 */
export const BOUNCE_PARAM = "bounced";

export function bounceTarget(): string {
  return `/?${BOUNCE_PARAM}=1`;
}

export function showsBounceNotice(searchParams: URLSearchParams): boolean {
  return searchParams.get(BOUNCE_PARAM) === "1";
}

/**
 * Public signup is closed during private launch (Aziz, 2 Jan 2027).
 * /signup renders the closed state while this is false; the legacy
 * multi-step flow stays reachable only for the terms-acceptance flow.
 * The hard closure is Supabase-side (signups disabled in the dashboard);
 * this switch only controls what the page renders. Flip to reopen.
 */
export function signupsOpen(): boolean {
  return false;
}

/**
 * Stripe checkout is closed during private launch (Aziz, 2 Jan 2027):
 * /api/billing/checkout refuses every new session while this is false,
 * for every caller. The webhook keeps running either way. Flip to
 * reopen.
 */
export function checkoutOpen(): boolean {
  return false;
}
