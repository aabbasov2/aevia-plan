import { NextResponse } from "next/server";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import {
  clientIp, consentCookieHeader, mintConsentCookie, sameOrigin,
} from "../consent-cookie";
import { CONSENT_POLICY_VERSION, CONSENT_VERSION } from "@/lib/analytics";

// Mints/clears the signed consent cookie the event endpoint requires.
// Called by setAnalyticsConsent() on Accept (granted) and on
// Reject/withdraw/deletion (denied → cookie cleared). Same-origin +
// JSON only, rate-limited fail-closed.
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403 });
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    return new NextResponse(null, { status: 415 });
  }
  const limit = await checkSharedRateLimit(
    `analytics-consent:${clientIp(request)}`, 30, 60_000, { failClosed: true },
  ).catch(() => ({ allowed: false }));
  if (!limit.allowed) return new NextResponse(null, { status: 429 });

  let body: { value?: string; v?: string; policy?: string };
  try {
    const text = await request.text();
    if (text.length > 512) return new NextResponse(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (body.value !== "granted" && body.value !== "denied") {
    return new NextResponse(null, { status: 400 });
  }
  // Minting requires the current consent version + policy: an old client
  // (or an expired/policy-mismatched record) cannot mint a fresh cookie.
  // Denied always clears, whatever version sent it.
  if (body.value === "granted" &&
      (body.v !== CONSENT_VERSION || body.policy !== CONSENT_POLICY_VERSION)) {
    return new NextResponse(null, { status: 400 });
  }
  if (body.value === "denied") {
    return new NextResponse(null, {
      status: 204,
      headers: { "Set-Cookie": consentCookieHeader(null, request) },
    });
  }
  const cookie = mintConsentCookie();
  if (!cookie) return new NextResponse(null, { status: 503 }); // fail closed
  return new NextResponse(null, {
    status: 204,
    headers: { "Set-Cookie": consentCookieHeader(cookie, request) },
  });
}
