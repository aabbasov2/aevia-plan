// Onboarding gating (inventory item 12, 30 Dec 2026): every entry path —
// Google OAuth return, email confirmation, password/OTP sign-in, the 18+
// terms gate, signed-in /signup — must route a user who has never finished
// onboarding through /onboarding exactly once. Previously only the email
// signup flow did; a new Google user landing via /signin went straight to
// /today, skipping onboarding and the founder welcome (which fires on
// onboarding arrival, once-only server-side).
//
// Durable signal: user_metadata.onboarding_completed_at, stamped by
// /onboarding finish(). user_metadata is user-writable, but this is UX
// routing, not a security boundary — forging it only skips your own
// onboarding. (The 18+/Terms acceptance gate stays app_metadata-only.)
//
// Grandfathering: accounts created before this gate shipped that already
// onboarded have no onboarding_completed_at. They do have
// user_metadata.welcome_sent_at (welcome fires on onboarding arrival), so
// a pre-cutoff account with a welcome sent is treated as onboarded. A
// pre-cutoff account with neither (e.g. an earlier Google skipper) still
// gets onboarding once. Accounts created after the cutoff are gated until
// they finish, even if they abandon mid-onboarding after the welcome
// fired — they resume from their saved draft instead of skipping forever.

export const ONBOARDING_COMPLETED_KEY = "onboarding_completed_at";
// Ship time of this gate (wave-2 QA P1 #7: the previous 2026-12-31
// cutoff was in the future at assignment time, grandfathering everyone
// who abandoned onboarding after deploy but before New Year; a first
// wave-3 pass then used 12:00Z, still ~1h ahead of the fix landing).
// This constant is the moment the gate code landed (2026-12-30 12:45
// EET). Accounts welcomed before it may legitimately lack the
// completion stamp; accounts welcomed after it cannot. If deploy
// slips materially, move this to the actual deploy time — never
// into the future.
export const ONBOARDING_GATE_CUTOFF_MS = Date.parse("2026-12-30T10:45:00.000Z");

type Metadata = Record<string, unknown> | null | undefined;

function hasTimestamp(metadata: Metadata, key: string): boolean {
  const value = metadata?.[key];
  return typeof value === "string" && value.length > 0 && !Number.isNaN(Date.parse(value));
}

function timestampMs(metadata: Metadata, key: string): number | null {
  const value = metadata?.[key];
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Grandfathered = onboarded before the gate shipped, proxied by a
 * welcome sent before the cutoff. A welcome sent AFTER the cutoff with
 * no completion stamp is an abandoner, not a grandfathered user — the
 * welcome fires on onboarding arrival, before finish().
 */
function welcomedBeforeGate(metadata: Metadata): boolean {
  const welcomeMs = timestampMs(metadata, "welcome_sent_at");
  return welcomeMs !== null && welcomeMs < ONBOARDING_GATE_CUTOFF_MS;
}

export function hasCompletedOnboarding(metadata: Metadata): boolean {
  return hasTimestamp(metadata, ONBOARDING_COMPLETED_KEY);
}

export function needsOnboarding(
  metadata: Metadata,
  // Kept for call-site compatibility and future policy use. It no
  // longer grandfathers by itself (wave-3): an account created before
  // the cutoff proves nothing — pre-gate skippers were created then
  // too. The only grandfather proof is a welcome sent BEFORE the
  // cutoff, which can only have fired under the old flow. The earlier
  // "pre-gate account + welcome whenever sent" clause re-grandfathered
  // post-gate abandoners whose accounts predated the gate: they
  // arrived post-gate (welcome fired), abandoned, and skipped forever.
  createdAt?: string | null,
): boolean {
  void createdAt;
  if (hasCompletedOnboarding(metadata)) return false;
  if (welcomedBeforeGate(metadata)) return false;
  return true;
}

// Metadata-only variant for JWT claims (middleware/update-session), which
// carry user_metadata but no account created_at. The welcome timestamp
// itself separates grandfathered users (welcomed before the gate) from
// post-gate abandoners (welcomed after it, never finished): the latter
// resume onboarding on every entry path, not just fresh sign-in.
export function needsOnboardingFromClaims(metadata: Metadata): boolean {
  if (hasCompletedOnboarding(metadata)) return false;
  if (welcomedBeforeGate(metadata)) return false;
  return true;
}

/**
 * Middleware decision (QA P1 #7): signed-in entry paths (/, /signin,
 * /signup) and direct app routes (/today, /calendar, …) all gate on
 * onboarding; previously only /signup?next=/today did, so deep-linking
 * /today skipped onboarding entirely. Exempt: onboarding itself and
 * password recovery. The terms-acceptance flow (/signup?acceptTerms=1)
 * is exempted by the caller before this check, and terms gating runs
 * first on app routes so legal acceptance precedes onboarding.
 */
// Recovery is exempt as a destination AND as a path: a signed-in
// never-onboarded user who follows a password-recovery link must
// reach recovery, not be hijacked into onboarding (the entry-path
// redirect in update-session still sends signed-in users onward to
// their destination once the gate check passes them through).
const GATE_EXEMPT_PREFIXES = ["/onboarding", "/reset-password", "/forgot-password"];
const GATE_ENTRY_PATHS = new Set(["/", "/signin", "/signup"]);

export function shouldGateToOnboarding(
  pathname: string,
  metadata: Metadata,
  safeNext?: string | null,
): boolean {
  if (GATE_EXEMPT_PREFIXES.some((path) => pathname === path || pathname.startsWith(`${path}/`))) {
    return false;
  }
  // An explicit recovery/onboarding destination is never hijacked.
  if (safeNext && GATE_EXEMPT_PREFIXES.some(
    (path) => safeNext === path || safeNext.startsWith(`${path}?`) || safeNext.startsWith(`${path}/`),
  )) return false;
  if (!needsOnboardingFromClaims(metadata)) return false;
  return GATE_ENTRY_PATHS.has(pathname) || isAppPathForGate(pathname);
}

// Local copy of the app-route list shape to keep this module
// dependency-free for middleware; lib/public-routes.ts is the source
// of truth and a regression test asserts the two agree.
export const ONBOARDING_GATED_APP_ROUTES = [
  "/today", "/plan", "/tasks", "/calendar", "/thoughts", "/aevia",
  "/projects", "/commitments", "/inbox", "/focus-world", "/membership",
  "/settings", "/pitch", "/admin",
];

function isAppPathForGate(pathname: string): boolean {
  return ONBOARDING_GATED_APP_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}

// Destinations that must never be hijacked into onboarding: password
// recovery and the gate itself. An explicit deep link is also honoured
// for a user who still needs onboarding only when it is not the default
// landing — no: a new account has nothing at a deep link yet, and the
// inventory bug is precisely "skips onboarding". Onboarding first, once;
// finish() then routes by plan choice.
const NEVER_HIJACK = ["/reset-password", "/forgot-password", "/signup", "/signin", "/onboarding"];

export function routeAfterAuth(
  next: string,
  metadata: Metadata,
  createdAt?: string | null,
): string {
  if (NEVER_HIJACK.some((path) => next === path || next.startsWith(`${path}?`) || next.startsWith(`${path}/`))) {
    return next;
  }
  return needsOnboarding(metadata, createdAt) ? "/onboarding" : next;
}
