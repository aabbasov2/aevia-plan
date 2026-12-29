import { NextResponse } from "next/server";
import { ANALYTICS_EVENTS, sanitizeProps, type AnalyticsEvent } from "@/lib/analytics";
import { recordProductEvent } from "@/lib/analytics-server";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import { createClient } from "@/lib/supabase/server";

// Consent-gated client events only (track() refuses without consent).
// Server re-validates the allowlist; stores no IP/email/content.
// Always 204: analytics must never break or slow the product visibly.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== new URL(request.url).host) {
    return new NextResponse(null, { status: 403 });
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = await checkSharedRateLimit(`analytics:${ip}`, 120, 60_000).catch(() => ({ allowed: true }));
  if (!limit.allowed) return new NextResponse(null, { status: 429 });

  let body: { event?: string; props?: Record<string, string | number | boolean>; sessionId?: string };
  try { body = await request.json(); } catch { return new NextResponse(null, { status: 400 }); }
  if (!body.event || !(ANALYTICS_EVENTS as readonly string[]).includes(body.event)) {
    return new NextResponse(null, { status: 400 });
  }
  const sessionId = /^[0-9a-f-]{36}$/i.test(body.sessionId ?? "")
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
