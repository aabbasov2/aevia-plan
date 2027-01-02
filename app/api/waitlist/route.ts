import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import { clientIp, sameOrigin } from "@/app/api/analytics/consent-cookie";
import {
  joinWaitlist,
  normalizeWaitlistEmail,
  waitlistSource,
} from "@/lib/waitlist";

// Public waitlist capture for the private-launch gate. Defence in depth,
// following the analytics event route's posture: same-origin only, shared
// rate limit that fails CLOSED, small body cap, strict email validation,
// service-role insert only (the waitlist table has RLS on, no policies).
// A duplicate address is a friendly 200, never an error.
const MAX_BODY_BYTES = 2048;

export async function POST(request: Request) {
  if (!sameOrigin(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  const limit = await checkSharedRateLimit(
    `waitlist:${clientIp(request)}`, 10, 60_000, { failClosed: true },
  ).catch(() => ({ allowed: false, retryAfterSeconds: 60 }));
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please wait a moment and try again." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    );
  }

  let body: { email?: unknown; source?: unknown };
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: "Request too large." }, { status: 413 });
    }
    body = JSON.parse(text) as { email?: unknown; source?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }

  const email = normalizeWaitlistEmail(body.email);
  if (!email) {
    return NextResponse.json({ error: "Enter a valid email address." }, { status: 400 });
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceRoleKey) {
    return NextResponse.json(
      { error: "The waitlist is unavailable right now. Please try again later." },
      { status: 503 },
    );
  }
  const admin = createAdminClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const result = await joinWaitlist(admin, email, waitlistSource(body.source));
  if (result.status === "unavailable") {
    console.error("waitlist: insert failed for a validated address");
    return NextResponse.json(
      { error: "The waitlist is unavailable right now. Please try again later." },
      { status: 503 },
    );
  }
  return NextResponse.json({ status: result.status });
}
