// Private-launch gate — SECRET side (Aziz's order, 2 Jan 2027).
//
// Production is gated while ~24 blocking P1s are burned down: marketing
// pages stay public and indexable, signup and Stripe checkout are closed,
// and the app itself is reachable only via a one-time secret access link
// (the same posture as the staged admin secret path: an unguessable
// constant in server-only code in a private repo).
//
// This module is SERVER-ONLY by contract: it holds the access token and
// may be imported only by middleware.ts, lib/supabase/update-session.ts
// and the /access route handler — never by a client component, so the
// token never reaches a client bundle. lib/private-gate.test.mts
// enforces the import allowlist and asserts the token literal exists
// nowhere else in the source tree. Non-secret gate switches and the
// bounce-flag constant live in lib/launch-gate.ts, which anything may
// import.

import { isPublicRoute } from "./public-routes.ts";

/** 256-bit random hex, generated for this gate. Server-only secret. */
export const PRIVATE_ACCESS_TOKEN =
  "ed1c1cda2ddfb1804f83fc59cf9e3ae7d036a4ad212b64ab2837c2cfaa259c65";

export const PRIVATE_ACCESS_COOKIE = "aevia-access";
/** Browsers cap cookie lifetime at 400 days; the access link is the key,
 * re-visiting it re-mints the cookie. */
export const PRIVATE_ACCESS_COOKIE_MAX_AGE = 60 * 60 * 24 * 400;

export function privateAccessPath(): string {
  return `/access/${PRIVATE_ACCESS_TOKEN}`;
}

/** The /access/<token> route itself (any token value reaches the handler;
 * the handler 404s wrong tokens without confirming the mechanism). */
export function isAccessPath(pathname: string): boolean {
  return pathname === "/access" || pathname.startsWith("/access/");
}

/**
 * Constant-time string equality (pure JS — middleware runs on the edge
 * runtime, where node:crypto is unavailable). Length is not secret here:
 * the token is a fixed-length random hex string.
 */
export function accessTokenMatches(candidate: string | null | undefined): boolean {
  if (!candidate) return false;
  const expected = PRIVATE_ACCESS_TOKEN;
  if (candidate.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= candidate.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

/** True when the request carries a valid private-access cookie value. */
export function hasPrivateAccess(cookieValue: string | null | undefined): boolean {
  return accessTokenMatches(cookieValue);
}

// Auth screens are gated even though isPublicRoute lists them for the
// signed-out session flow: during private launch, sign-in itself sits
// behind the access link (mockup set, gate-stranger-view 2027-01-02 §4).
const GATE_AUTH_ROUTES = ["/signin", "/signup", "/forgot-password", "/reset-password"];

export type GateDecision = "open" | "gated" | "access";

/**
 * Route classification for the gate. "open" follows the existing public
 * classification (lib/public-routes.ts) exactly — marketing pages, legal,
 * the demo, Stripe's webhook and the other already-public API exceptions
 * keep their current behaviour — plus the new waitlist endpoint. The
 * auth screens and everything else (app routes, admin, the remaining
 * APIs) are "gated": no access cookie, no entry.
 */
export function gateDecision(pathname: string): GateDecision {
  if (isAccessPath(pathname)) return "access";
  if (pathname === "/api/waitlist") return "open";
  if (GATE_AUTH_ROUTES.includes(pathname)) return "gated";
  if (isPublicRoute(pathname)) return "open";
  return "gated";
}
