import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/api-guard";
import {
  STUDENT_CODE_MAX_ATTEMPTS,
  STUDENT_CODE_RESEND_MS,
  STUDENT_CODE_TTL_MS,
  generateStudentCode,
  hashStudentCode,
  institutionDomain,
  normalizeUniversityEmail,
  sendStudentCodeEmail,
  studentCodeMatches,
  verifiedFields,
  type StudentVerificationRow,
} from "@/lib/student-verification";

// Student verification by university-email code. Writes are service-role
// only (RLS lets users read their own state, never write it — no
// self-verification). POST {action:"start",email} mails a 6-digit code;
// POST {action:"confirm",code} verifies it: 12-month verification, first
// 6 months free, granted once.
export async function POST(request: Request) {
  const guard = await requireApiUser(request, "student-verification", 10);
  if (guard.response) return guard.response;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    return NextResponse.json(
      { error: "Student verification is not configured yet." },
      { status: 503 },
    );
  }
  const admin = createServiceClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const userId = guard.userId!;
  const body = (await request.json().catch(() => ({}))) as {
    action?: string;
    email?: string;
    code?: string;
  };
  const now = new Date();

  const { data: existing, error: readError } = await admin
    .from("student_verifications")
    .select(
      "status,university_email,expires_at,free_semester_ends_at,code_hash,code_expires_at,code_attempts,code_sent_at",
    )
    .eq("user_id", userId)
    .maybeSingle<StudentVerificationRow>();
  if (readError) {
    console.error("student verification read failed", readError.message);
    return NextResponse.json(
      { error: "Student verification is unavailable right now." },
      { status: 502 },
    );
  }

  const alreadyVerified =
    existing?.status === "verified" &&
    (!existing.expires_at || Date.parse(existing.expires_at) > now.getTime());

  if (body.action === "start") {
    if (alreadyVerified) {
      return NextResponse.json({
        verified: true,
        freeUntil: existing.free_semester_ends_at,
        expiresAt: existing.expires_at,
      });
    }
    const email = normalizeUniversityEmail(body.email);
    if (!email) {
      return NextResponse.json(
        {
          error:
            "Enter your university email — it needs to be on a university domain (for example .edu, .ac.uk, taltech.ee or ut.ee).",
        },
        { status: 400 },
      );
    }
    const lastSent = existing?.code_sent_at ? Date.parse(existing.code_sent_at) : NaN;
    if (Number.isFinite(lastSent) && now.getTime() - lastSent < STUDENT_CODE_RESEND_MS) {
      return NextResponse.json(
        { error: "A code was just sent. Wait a minute before asking for another." },
        { status: 429 },
      );
    }
    const code = generateStudentCode();
    const { error: upsertError } = await admin.from("student_verifications").upsert(
      {
        user_id: userId,
        university_email: email,
        institution_domain: institutionDomain(email),
        status: "pending",
        verified_at: null,
        expires_at: null,
        // Preserve a previously granted free semester: re-verifying after a
        // year must not mint a second free semester.
        free_semester_ends_at: existing?.free_semester_ends_at ?? null,
        code_hash: hashStudentCode(userId, email, code, serviceKey),
        code_expires_at: new Date(now.getTime() + STUDENT_CODE_TTL_MS).toISOString(),
        code_attempts: 0,
        code_sent_at: now.toISOString(),
      },
      { onConflict: "user_id" },
    );
    if (upsertError) {
      console.error("student verification upsert failed", upsertError.message);
      return NextResponse.json(
        { error: "Student verification is unavailable right now." },
        { status: 502 },
      );
    }
    const sent = await sendStudentCodeEmail({ to: email, code });
    if (!sent) {
      // Invalidate the code so a stale one can't be used if mail was the
      // problem; the user can retry after the cooldown.
      await admin
        .from("student_verifications")
        .update({ code_hash: null, code_expires_at: null })
        .eq("user_id", userId);
      return NextResponse.json(
        { error: "We couldn't send the code email. Try again in a minute." },
        { status: 502 },
      );
    }
    return NextResponse.json({ sent: true, email });
  }

  if (body.action === "confirm") {
    if (alreadyVerified) {
      return NextResponse.json({
        verified: true,
        freeUntil: existing.free_semester_ends_at,
        expiresAt: existing.expires_at,
      });
    }
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!existing || existing.status !== "pending" || !existing.code_hash) {
      return NextResponse.json(
        { error: "Request a verification code first." },
        { status: 400 },
      );
    }
    if (
      !existing.code_expires_at ||
      Date.parse(existing.code_expires_at) <= now.getTime()
    ) {
      return NextResponse.json(
        { error: "That code has expired. Request a new one." },
        { status: 400 },
      );
    }
    if ((existing.code_attempts ?? 0) >= STUDENT_CODE_MAX_ATTEMPTS) {
      return NextResponse.json(
        { error: "Too many wrong codes. Request a new one." },
        { status: 429 },
      );
    }
    if (
      !studentCodeMatches(userId, existing.university_email, code, existing.code_hash, serviceKey)
    ) {
      await admin
        .from("student_verifications")
        .update({ code_attempts: (existing.code_attempts ?? 0) + 1 })
        .eq("user_id", userId);
      return NextResponse.json(
        { error: "That code didn't match. Check the email and try again." },
        { status: 400 },
      );
    }
    const fields = verifiedFields(existing, now);
    const { error: updateError } = await admin
      .from("student_verifications")
      .update(fields)
      .eq("user_id", userId);
    if (updateError) {
      console.error("student verification update failed", updateError.message);
      return NextResponse.json(
        { error: "Student verification is unavailable right now." },
        { status: 502 },
      );
    }
    return NextResponse.json({
      verified: true,
      freeUntil: fields.free_semester_ends_at,
      expiresAt: fields.expires_at,
    });
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
