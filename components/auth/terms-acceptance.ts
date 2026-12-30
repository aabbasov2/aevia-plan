// 18+ declaration + Terms/Privacy acceptance recording (2026-12-30).
// Declaration only — no ID check, per Aziz's decision. Only the
// server-stamped app_metadata record counts as proof: user_metadata is
// user-writable, so an acceptance record there can be forged or deleted
// by the account holder and is never trusted on its own. Email signup
// still writes user_metadata at signUp (pre-session), then stamps
// app_metadata via /api/account/terms-acceptance as soon as a session
// exists; Google, password sign-in and callback returns without an
// app_metadata record are gated through /signup?acceptTerms=1.
// Bump TERMS_VERSION when the Terms materially change: everyone is then
// re-gated on their next sign-in/callback return (live sessions are not
// re-gated until then — middleware acceptance check is a known gap).
export const TERMS_VERSION = "2026-12-30";

export type TermsAcceptance = {
  v: string;
  at: string; // ISO timestamp of the declaration
  method: "email" | "google" | "gate";
  age18: true;
};

export function acceptanceRecord(
  method: TermsAcceptance["method"],
  now: Date = new Date(),
): TermsAcceptance {
  return { v: TERMS_VERSION, at: now.toISOString(), method, age18: true };
}

function isValidAcceptance(value: unknown, nowMs: number = Date.now()): value is TermsAcceptance {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const a = value as Record<string, unknown>;
  // Exact shape only: extra/missing keys mean it was not written by
  // acceptanceRecord() and is not trusted.
  const keys = Object.keys(a).sort();
  if (keys.join(",") !== "age18,at,method,v") return false;
  if (a.v !== TERMS_VERSION || a.age18 !== true) return false;
  if (a.method !== "email" && a.method !== "google" && a.method !== "gate") return false;
  if (typeof a.at !== "string") return false;
  const atMs = Date.parse(a.at);
  if (Number.isNaN(atMs)) return false;
  // Canonical ISO form exactly as acceptanceRecord() writes it, not
  // future-dated (beyond clock skew), and not backdated before this
  // Terms version existed.
  if (new Date(atMs).toISOString() !== a.at) return false;
  if (atMs > nowMs + 300_000) return false;
  if (atMs < Date.parse(`${TERMS_VERSION}T00:00:00.000Z`)) return false;
  return true;
}

/**
 * True only when app_metadata (server-stamped, not user-writable)
 * carries a current-version acceptance. The userMetadata argument is
 * accepted for call-site compatibility but deliberately NOT trusted:
 * it is user-writable and forgeable.
 */
export function hasRecordedAcceptance(
  appMetadata: Record<string, unknown> | null | undefined,
  _userMetadata?: Record<string, unknown> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  return isValidAcceptance(appMetadata?.terms_acceptance, nowMs);
}
