import { NextRequest, NextResponse } from "next/server";
import {
  createGoogleAdminClient,
  decryptGoogleToken,
  encryptGoogleToken,
  getAeviaUser,
  getGoogleConnection,
  googleCalendarIsConfigured,
  googleOAuthConfig,
  verifyOAuthState,
} from "@/lib/google-calendar-server";

const STATE_COOKIE = "aevia-google-oauth-state";
const SETTINGS_URL = "/settings/password";

function finish(request: NextRequest, status: string) {
  const response = NextResponse.redirect(new URL(`${SETTINGS_URL}?googleCalendar=${status}`, request.url));
  response.cookies.set(STATE_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/google-calendar/callback",
    maxAge: 0,
  });
  return response;
}

export async function GET(request: NextRequest) {
  const user = await getAeviaUser();
  if (!user) return finish(request, "error");
  if (!googleCalendarIsConfigured()) return finish(request, "not_configured");
  const state = request.nextUrl.searchParams.get("state") ?? "";
  const nonce = request.cookies.get(STATE_COOKIE)?.value ?? "";
  if (!verifyOAuthState(state, nonce, user.id)) return finish(request, "error");
  if (request.nextUrl.searchParams.has("error")) return finish(request, "denied");
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return finish(request, "error");

  try {
    const config = googleOAuthConfig()!;
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.redirectUri,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const tokens = await tokenResponse.json().catch(() => null);
    if (!tokenResponse.ok || typeof tokens?.access_token !== "string") return finish(request, "error");
    // Partial consent: user may untick the calendar scope. Without it the
    // connection would fail every sync, so refuse and say so.
    const grantedScopes = typeof tokens.scope === "string" ? tokens.scope.split(" ") : [];
    if (!grantedScopes.includes("https://www.googleapis.com/auth/calendar.events.owned")) return finish(request, "scope_denied");

    const existing = await getGoogleConnection(user.id);

    // Identity first: a refresh token may only be reused for the SAME
    // Google account. Reusing the previous account's token while storing
    // the new account's email would label the connection B while syncing A.
    const identityResponse = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const identity = await identityResponse.json().catch(() => null);
    if (!identityResponse.ok || typeof identity?.email !== "string" || identity.email_verified === false) return finish(request, "error");
    const accountChanged = Boolean(existing && existing.google_email.toLowerCase() !== identity.email.toLowerCase());

    let refreshToken = typeof tokens.refresh_token === "string" ? tokens.refresh_token : null;
    if (!refreshToken && existing && !accountChanged) {
      try { refreshToken = decryptGoogleToken(existing.refresh_token_ciphertext, user.id); } catch { refreshToken = null; }
    }
    if (!refreshToken) return finish(request, "error");

    if (accountChanged && existing) {
      // Revoke the old account's grant; its events stay in Aevia stamped
      // with the old account and are never copied into the new account
      // (sync skips account-mismatch links). Disconnect removes them.
      try {
        const oldToken = decryptGoogleToken(existing.refresh_token_ciphertext, user.id);
        await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: oldToken }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch { /* best effort; the new connection still proceeds */ }
    }

    const db = createGoogleAdminClient();
    const { error } = await db.from("google_calendar_connections").upsert({
      user_id: user.id,
      google_email: identity.email,
      refresh_token_ciphertext: encryptGoogleToken(refreshToken, user.id),
      token_scope: typeof tokens.scope === "string" ? tokens.scope : "openid email https://www.googleapis.com/auth/calendar.events.owned",
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    return finish(request, accountChanged ? "connected_account_changed" : "connected");
  } catch (error) {
    console.error("Google Calendar OAuth callback failed", error instanceof Error ? error.message : "unknown error");
    return finish(request, "error");
  }
}
