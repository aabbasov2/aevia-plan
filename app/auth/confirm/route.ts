import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseAuthLink } from "@/lib/auth-link";

function fail(request: NextRequest) {
  const signIn = new URL("/signin", request.url);
  signIn.searchParams.set("error", "confirmation");
  return NextResponse.redirect(signIn);
}
function success(request: NextRequest, next: string) {
  const response = NextResponse.redirect(new URL(next, request.url), 303);
  response.cookies.set("aevia-auth-reveal", "1", { path: "/", maxAge: 30, sameSite: "lax" });
  return response;
}
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

async function alreadySignedIn() {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    return Boolean(data.user);
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const link = parseAuthLink(request.nextUrl.searchParams);
  // A confirmation link is one-time. If the account is already confirmed and
  // signed in (e.g. via Google or the 6-digit code), the token will read as
  // invalid/expired — that is success, not an error. Send them onward.
  if (link.kind !== "invalid" && (await alreadySignedIn())) {
    return success(request, link.next);
  }
  if (link.kind === "code") {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(link.code);
      if (!error) return success(request, link.next);
    } catch {}
    return fail(request);
  }
  if (link.kind === "token_hash") {
    // Interstitial POST: email scanners prefetch GET links and would consume
    // the one-time token before the user clicks. Only a human POST verifies.
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Confirm — Aevia Plan</title></head><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0b0d;color:#f5efe4;font-family:system-ui,sans-serif"><main style="max-width:420px;padding:32px;text-align:center"><p style="color:#d8b26a;letter-spacing:.2em">ΛEVIΛ</p><h1 style="font-weight:600">Confirm your email</h1><p style="color:#b8b0a0">One tap finishes confirmation and opens Aevia.</p><form method="post" action="/auth/confirm"><input type="hidden" name="token_hash" value="${esc(link.tokenHash)}"><input type="hidden" name="type" value="${esc(link.type)}"><input type="hidden" name="next" value="${esc(link.next)}"><button type="submit" style="margin-top:16px;padding:14px 28px;border:0;border-radius:999px;background:#d8b26a;color:#171208;font-size:16px;font-weight:700;cursor:pointer">Confirm and continue</button></form></main></body></html>`;
    return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
  }
  return fail(request);
}

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const params = new URLSearchParams();
  for (const key of ["token_hash", "type", "next"]) {
    const value = form.get(key);
    if (typeof value === "string") params.set(key, value);
  }
  const link = parseAuthLink(params);
  if (link.kind !== "token_hash") return fail(request);
  if (await alreadySignedIn()) return success(request, link.next);
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ type: link.type, token_hash: link.tokenHash });
    if (!error) return success(request, link.next);
    // Log the failure class only — never the token — so auth logs can be
    // correlated with Supabase's own logs when a link is reported broken.
    console.error("auth confirm verify failed", { type: link.type, code: error.code, status: error.status });
    if (await alreadySignedIn()) return success(request, link.next);
  } catch (error) {
    console.error("auth confirm verify threw", { type: link.type, name: error instanceof Error ? error.name : "unknown" });
  }
  return fail(request);
}
