import { NextResponse } from "next/server";
import { ANALYTICS_EVENTS, sanitizeProps, type AnalyticsEvent } from "@/lib/analytics";
import { recordProductEvent } from "@/lib/analytics-server";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import { createClient } from "@/lib/supabase/server";
import {
  clientIp, consentCookieFromRequest, sameOrigin, verifyConsentCookie,
} from "../consent-cookie";

// First-party consent-gated events only. Defence in depth, all fail-closed:
// same-origin, signed consent cookie (minted on Accept), rate limit that
// fails CLOSED, 2 KB body cap, event allowlist, enum/range prop values.
// Stores no IP/email/content. Residual: a forger can mint their own
// consent cookie and send allowlisted events within the rate limit; see
// consent-cookie.ts. 204 on success so analytics never breaks the product.
const MAX_BODY_BYTES = 2048;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  if (!sameOrigin(request)) return new NextResponse(null, { status: 403 });
  if (!verifyConsentCookie(consentCookieFromRequest(request))) {
    return new NextResponse(null, { status: 403 });
  }
  const limit = await checkSharedRateLimit(
    `analytics:${clientIp(request)}`, 60, 60_000, { failClosed: true },
  ).catch(() => ({ allowed: false }));
  if (!limit.allowed) return new NextResponse(null, { status: 429 });

  let body: { event?: string; props?: Record<string, string | number | boolean>; sessionId?: string };
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) return new NextResponse(null, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  if (!body.event || !(ANALYTICS_EVENTS as readonly string[]).includes(body.event)) {
    return new NextResponse(null, { status: 400 });
  }
  const sessionId = UUID_RE.test(body.sessionId ?? "")
    ? body.sessionId! : "00000000-0000-4000-8000-000000000000";
  let userId: string | null = null;
  try {
    const { data } = await (await createClient()).auth.getUser();
    userId = data.user?.id ?? null;
  } catch { /* anonymous event */ }
  await recordProductEvent({
    userId, sessionId, event: body.event,
    props: sanitizeProps(body.event as AnalyticsEvent, body.props ?? {}),
  });
  return new NextResponse(null, { status: 204 });
}
