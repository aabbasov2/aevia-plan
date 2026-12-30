import { NextResponse } from "next/server";
import { createGoogleAdminClient, decryptGoogleToken, getAeviaUser, getGoogleConnection } from "@/lib/google-calendar-server";

export async function POST() {
  const user = await getAeviaUser();
  if (!user) return NextResponse.json({ error: "Sign in to manage Google Calendar." }, { status: 401 });
  // No googleCalendarIsConfigured() gate: disconnect must stay possible
  // exactly when server config/key is broken, so the stored token row and
  // synced copies can always be removed locally. Revocation is best-effort.
  try {
    const connection = await getGoogleConnection(user.id);
    let googleRevoked = true;
    let removedSynced = 0;
    if (connection) {
      googleRevoked = false;
      try {
        const token = decryptGoogleToken(connection.refresh_token_ciphertext, connection.user_id);
        const res = await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token }),
          signal: AbortSignal.timeout(10_000),
        });
        googleRevoked = res.ok;
        if (!googleRevoked && res.status === 400) {
          const body = await res.json().catch(() => null);
          googleRevoked = body?.error === "invalid_token";
        }
      } catch { googleRevoked = false; }
      const admin = createGoogleAdminClient();
      const { error } = await admin.from("google_calendar_connections").delete().eq("user_id", user.id);
      if (error) throw error;
      const { data: removed, error: removeError } = await admin.from("calendar_events").delete().eq("user_id", user.id).not("data->>googleEventId", "is", null).select("id");
      if (removeError) throw removeError;
      removedSynced = removed?.length ?? 0;
    }
    return NextResponse.json({ disconnected: true, googleRevoked, removedSynced });
  } catch {
    return NextResponse.json({ error: "Google Calendar could not be disconnected right now." }, { status: 503 });
  }
}
