import { NextResponse } from "next/server";
import { createClient as createAdminClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import {
  hasWelcomeBeenSent,
  sendWelcomeEmail,
  welcomeMetadataPatch,
} from "@/lib/welcome-email";

// Founder welcome email, sent at most once per user. The client calls this
// fire-and-forget after signup/onboarding; everything after auth is
// fail-soft (HTTP 200 with sent:false) so email trouble can never break
// getting into the app. Once-only is enforced in layers:
//   1. user_metadata.welcome_sent_at guard (durable),
//   2. a stable Resend Idempotency-Key per user (concurrent calls and
//      retries after a lost response collapse into one send).
// welcome_sent_at is written only after Resend accepts the email, so a
// not-configured/provider failure leaves the user eligible on a later call.
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "welcome", 5);
  if (guard.response) return guard.response;
  const userId = guard.userId!;

  try {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user || user.id !== userId || !user.email) {
      return NextResponse.json({ sent: false, reason: "no_email" });
    }
    if (hasWelcomeBeenSent(user.user_metadata)) {
      return NextResponse.json({ sent: false, alreadySent: true });
    }
    if (!process.env.RESEND_API_KEY) {
      return NextResponse.json({ sent: false, reason: "not_configured" });
    }

    // Greeting name: the profile display name the user set, else the auth
    // metadata name (e.g. from Google). Either lookup failing is fine —
    // the email falls back to a neutral greeting.
    let name: string | null = null;
    try {
      const { data: profile } = await supabase
        .from("profiles")
        .select("display_name")
        .eq("id", userId)
        .maybeSingle();
      name = profile?.display_name ?? null;
    } catch {
      name = null;
    }
    if (!name) {
      const metadataName = user.user_metadata?.full_name ?? user.user_metadata?.name;
      name = typeof metadataName === "string" ? metadataName : null;
    }

    const result = await sendWelcomeEmail({ userId, to: user.email, name });
    if (!result.ok) {
      console.error("welcome-email: send failed", result.reason, result.status);
      return NextResponse.json({ sent: false, reason: result.reason });
    }

    const marked = await markWelcomeSent(supabase, userId, user.user_metadata);
    if (!marked) {
      // Email is out; only the durable guard failed to persist. The
      // idempotency key still prevents a duplicate within Resend's window,
      // but log loudly so a persistent marking failure gets fixed before
      // anyone could be welcomed twice.
      console.error("welcome-email: sent but welcome_sent_at could not be saved");
    }
    return NextResponse.json({ sent: true, alreadySent: false, marked });
  } catch {
    console.error("welcome-email: unexpected failure");
    return NextResponse.json({ sent: false, reason: "unexpected" });
  }
}

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Persist welcome_sent_at. Prefers the service role (works even if the
 * session is about to rotate, and re-reads the freshest metadata so other
 * keys are preserved); falls back to the user's own metadata update when
 * SUPABASE_SERVICE_ROLE_KEY is not configured.
 */
async function markWelcomeSent(
  supabase: ServerClient,
  userId: string,
  sessionMetadata: Record<string, unknown> | null | undefined,
): Promise<boolean> {
  const sentAt = new Date().toISOString();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && serviceRoleKey) {
    try {
      const admin = createAdminClient(url, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      const { data } = await admin.auth.admin.getUserById(userId);
      const metadata = data.user?.user_metadata ?? sessionMetadata;
      if (hasWelcomeBeenSent(metadata)) return true;
      const { error } = await admin.auth.admin.updateUserById(userId, {
        user_metadata: welcomeMetadataPatch(metadata, sentAt),
      });
      if (!error) return true;
      console.error("welcome-email: service-role metadata update failed", error.message);
    } catch {
      console.error("welcome-email: service-role metadata update threw");
    }
    // Fall through to the session update rather than giving up.
  }
  try {
    const { error } = await supabase.auth.updateUser({
      data: welcomeMetadataPatch(sessionMetadata, sentAt),
    });
    if (error) console.error("welcome-email: metadata update failed", error.message);
    return !error;
  } catch {
    return false;
  }
}
