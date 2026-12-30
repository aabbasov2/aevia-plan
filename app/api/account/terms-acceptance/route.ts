import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createGoogleAdminClient } from "@/lib/google-calendar-server";
import { acceptanceRecord, hasRecordedAcceptance } from "@/components/auth/terms-acceptance";

// Stamps the 18+/Terms acceptance into app_metadata (service-role only,
// not user-writable). Called by the /auth/accept-terms gate after the
// user ticks the declaration. Idempotent: an existing current-version
// record is kept with its original timestamp.
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "terms-acceptance", 10, { failClosed: true });
  if (guard.response) return guard.response;
  const body = await request.json().catch(() => null);
  if (body?.accepted !== true || body?.age18 !== true) {
    return NextResponse.json(
      { error: "Confirm you are 18 or over and accept the Terms and Privacy Policy." },
      { status: 400 },
    );
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json(
      { error: "Acceptance could not be recorded. Contact privacy@aeviaplan.com." },
      { status: 503 },
    );
  }
  try {
    const admin = createGoogleAdminClient();
    const { data, error } = await admin.auth.admin.getUserById(guard.userId!);
    if (error || !data.user) throw error ?? new Error("user not found");
    if (hasRecordedAcceptance(data.user.app_metadata, data.user.user_metadata)) {
      return NextResponse.json({ recorded: true, alreadyRecorded: true });
    }
    const { error: updateError } = await admin.auth.admin.updateUserById(guard.userId!, {
      app_metadata: {
        ...data.user.app_metadata,
        terms_acceptance: acceptanceRecord("gate"),
      },
    });
    if (updateError) throw updateError;
    return NextResponse.json({ recorded: true });
  } catch (error) {
    console.error("terms-acceptance: stamp failed",
      error instanceof Error ? error.message : error);
    return NextResponse.json(
      { error: "Acceptance could not be recorded. Try again in a moment." },
      { status: 503 },
    );
  }
}
