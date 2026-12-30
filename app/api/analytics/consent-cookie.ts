import { createHmac, timingSafeEqual } from "node:crypto";

// Signed consent attestation cookie. The event endpoint stores nothing
// without it, so consent is no longer pure client-trust: a caller must
// first POST /api/analytics/consent (same-origin) to mint it, exactly as
// the banner's Accept does. Residual, honestly: a determined forger can
// mint a cookie for their own browser/IP and then send allowlisted,
// enum-validated events within the rate limit — the server cannot
// distinguish that from a real Accept. What it prevents is storing
// events for a browser/user that never accepted, and third parties
// attaching events to a signed-in victim who rejected.
export const CONSENT_COOKIE = "aevia-analytics-consent";
export const CONSENT_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // re-ask yearly

function secret(): string | null {
  return process.env.ANALYTICS_CONSENT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || null;
}
function sign(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url");
}
/** Cookie value for a granted consent, or null when unconfigured (fail closed). */
export function mintConsentCookie(nowMs = Date.now()): string | null {
  const key = secret();
  if (!key) return null;
  const payload = `v2.granted.${Math.floor(nowMs / 1000)}`;
  return `${payload}.${sign(payload, key)}`;
}
export function verifyConsentCookie(value: string | null | undefined, nowMs = Date.now()): boolean {
  const key = secret();
  if (!key || !value) return false;
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  const [v, state, tsRaw, sig] = parts;
  if (v !== "v2" || state !== "granted") return false;
  const ts = Number(tsRaw);
  if (!Number.isInteger(ts) || ts <= 0) return false;
  const ageSeconds = Math.floor(nowMs / 1000) - ts;
  if (ageSeconds < -300 || ageSeconds > CONSENT_COOKIE_MAX_AGE) return false;
  const expected = sign(`${v}.${state}.${tsRaw}`, key);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function consentCookieFromRequest(request: Request): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === CONSENT_COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}
export function consentCookieHeader(value: string | null, request: Request): string {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  if (!value) {
    return `${CONSENT_COOKIE}=; Path=/api/analytics; Max-Age=0; HttpOnly; SameSite=Lax${secure}`;
  }
  return `${CONSENT_COOKIE}=${encodeURIComponent(value)}; Path=/api/analytics; Max-Age=${CONSENT_COOKIE_MAX_AGE}; HttpOnly; SameSite=Lax${secure}`;
}
/** Same-origin check that never throws on a malformed Origin header. */
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}
export function clientIp(request: Request): string {
  // Vercel sets x-real-ip to the platform-observed client IP; the first
  // x-forwarded-for entry is client-influencable, so it is only a fallback.
  return request.headers.get("x-real-ip")?.trim()
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "unknown";
}
