import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { requireApiUser } from "@/lib/api-guard";
import {
  STUDENT_CODE_TTL_MS,
  STUDENT_MANUAL_REVIEW_EMAIL,
  addMonths,
  classifyUniversityEmail,
  generateStudentCode,
  hashStudentCode,
  isStudentVerifiedActive,
  resolveFreeUntil,
  storedStudentEmailStillQualifies,
  sendStudentCodeEmail,
  type StudentVerificationRow,
} from "@/lib/student-verification";

// Student verification by university-email code. Writes are service-role
// only (RLS lets users read their own state, never write it — no
// self-verification). POST {action:"start",email} mails a 6-digit code;
// POST {action:"confirm",code} verifies it: 12-month verification, first
// month free once per verified inbox, then €24/semester never auto-charged.
//
// P0 #4 hardening (30 Dec 2026): anchored institution-domain allowlist
// (lib/student-verification.ts), and all state transitions go through the
// atomic RPCs in migration 202612300003_student_gate_hardening.sql —
// unique verified inbox, free-month claim/tombstone, attempt budget that
// resending never resets, per-account + per-target send caps, and a
// confirm bound to user+email+code+expiry. If the migration has not been
// applied the RPCs are missing and this route fails closed (503); it
// never falls back to the old non-atomic read-then-write path.
//
// Response contract for the UI (MembershipPage): every verified/start
// response carries freeUntil + freeMonthUsed + freeMonthState
// ("newly_granted" | "active" | "used" | "available" on start) so copy never promises a free
// month that was already used. Rejected domains carry manualReview:true
// when the address may be an unlisted institution.

type StartRpcResult = {
  outcome:
    | "sent"
    | "already_verified"
    | "email_taken"
    | "cooldown"
    | "locked"
    | "account_cap"
    | "target_cap";
  free_until?: string | null;
  expires_at?: string | null;
  free_month_used?: boolean;
  free_month_used_any?: boolean;
  free_month_state?: string;
};

type ConfirmRpcResult = {
  outcome:
    | "verified"
    | "wrong"
    | "locked"
    | "expired"
    | "stale"
    | "no_code"
    | "email_taken";
  free_until?: string | null;
  expires_at?: string | null;
  free_month_used?: boolean;
  free_month_state?: string;
  attempts_remaining?: number;
};

function verifiedResponse(result: {
  free_until?: string | null;
  expires_at?: string | null;
  free_month_used?: boolean;
  free_month_state?: string;
}) {
  return NextResponse.json({
    verified: true,
    freeUntil: result.free_until ?? null,
    expiresAt: result.expires_at ?? null,
    freeMonthUsed: result.free_month_used ?? true,
    freeMonthState: result.free_month_state ?? "used",
  });
}

const EMAIL_TAKEN_ERROR =
  "That university email is already verified on another Aevia account. " +
  `If that account is yours and you can't access it, contact ${STUDENT_MANUAL_REVIEW_EMAIL}.`;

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
      "status,university_email,normalized_email,expires_at,free_semester_ends_at,code_hash,code_expires_at,code_attempts,code_sent_at",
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

  // Fail closed on legacy null/garbage expiry: not "verified forever".
  // H2: also re-validate the stored domain — a legacy verified fake
  // domain is not "already verified", it must re-verify on a real
  // university inbox. Starting verification for a DIFFERENT inbox is
  // likewise allowed through to the RPC (change of university email);
  // the RPC preserves the free-month end and claim rules.
  const startClassified = body.action === "start"
    ? classifyUniversityEmail(body.email)
    : null;
  const startingDifferentInbox = Boolean(
    startClassified?.ok && existing &&
    startClassified.normalizedEmail !== existing.normalized_email,
  );
  if (
    isStudentVerifiedActive(existing, now) &&
    storedStudentEmailStillQualifies(existing!.university_email) &&
    !startingDifferentInbox
  ) {
    const free = resolveFreeUntil(existing!.free_semester_ends_at, now);
    return verifiedResponse({
      free_until: existing!.free_semester_ends_at,
      expires_at: existing!.expires_at,
      free_month_used: free.freeMonthUsed,
      free_month_state: free.freeMonthState,
    });
  }

  if (body.action === "start") {
    const classified = classifyUniversityEmail(body.email);
    if (!classified.ok) {
      return NextResponse.json(
        {
          error: classified.manualReview
            ? "We don't recognise that university domain yet. Use your university email if you have one on a recognised domain, " +
              `or email ${STUDENT_MANUAL_REVIEW_EMAIL} from that address with proof of enrolment and we'll verify you manually.`
            : "Enter your university email — it needs to be on a university domain (for example .edu, .ac.uk, taltech.ee or ut.ee). Personal email addresses don't qualify.",
          manualReview: classified.manualReview,
        },
        { status: 400 },
      );
    }
    const { email, normalizedEmail, domain } = classified;
    const code = generateStudentCode();
    const codeHash = hashStudentCode(userId, email, code, serviceKey);
    const { data, error } = await admin.rpc("student_start_code", {
      p_user_id: userId,
      p_email: email,
      p_normalized_email: normalizedEmail,
      p_domain: domain,
      p_code_hash: codeHash,
      p_now: now.toISOString(),
      p_code_expires_at: new Date(now.getTime() + STUDENT_CODE_TTL_MS).toISOString(),
    });
    if (error || !data) {
      // Missing RPC (migration not applied) or DB failure: fail closed.
      console.error("student start rpc failed", error?.message);
      return NextResponse.json(
        { error: "Student verification is unavailable right now." },
        { status: 503 },
      );
    }
    const result = data as StartRpcResult;
    switch (result.outcome) {
      case "already_verified":
        return verifiedResponse(result);
      case "email_taken":
        return NextResponse.json({ error: EMAIL_TAKEN_ERROR }, { status: 409 });
      case "cooldown":
        return NextResponse.json(
          { error: "A code was just sent. Wait a minute before asking for another." },
          { status: 429 },
        );
      case "locked":
        return NextResponse.json(
          {
            error:
              "Too many wrong codes. Verification is paused for this account — try again tomorrow.",
          },
          { status: 429 },
        );
      case "account_cap":
        return NextResponse.json(
          { error: "Too many codes requested. Try again later." },
          { status: 429 },
        );
      case "target_cap":
        return NextResponse.json(
          {
            error:
              "Too many codes have been sent to that inbox recently. Try again later.",
          },
          { status: 429 },
        );
      case "sent":
        break;
      default:
        return NextResponse.json(
          { error: "Student verification is unavailable right now." },
          { status: 503 },
        );
    }
    const sent = await sendStudentCodeEmail({
      to: email,
      code,
      // Branch the email copy on the claim table too, so a returning /
      // rejoined student is never promised a second free month. This is
      // only disclosed inside the email to that inbox, not in the API
      // response below (which reflects the requester's own row only).
      freeMonthUsed: result.free_month_used_any ?? result.free_month_used ?? false,
    });
    if (!sent) {
      // Invalidate exactly this code (conditional on its hash, so a newer
      // code from a concurrent start is untouched). The send still counts
      // toward the caps/cooldown, so mail failures cannot be looped.
      await admin
        .from("student_verifications")
        .update({ code_hash: null, code_expires_at: null })
        .eq("user_id", userId)
        .eq("status", "pending")
        .eq("code_hash", codeHash);
      return NextResponse.json(
        { error: "We couldn't send the code email. Try again in a minute." },
        { status: 502 },
      );
    }
    return NextResponse.json({
      sent: true,
      email,
      freeUntil: result.free_until ?? null,
      freeMonthUsed: result.free_month_used ?? false,
      freeMonthState: result.free_month_used ? "used" : "available",
    });
  }

  if (body.action === "confirm") {
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!existing || existing.status !== "pending" || !existing.code_hash) {
      return NextResponse.json(
        { error: "Request a verification code first." },
        { status: 400 },
      );
    }
    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json(
        { error: "Enter the 6-digit code from the email." },
        { status: 400 },
      );
    }
    const email = existing.university_email;
    const classified = classifyUniversityEmail(email);
    // H1/H2: a pending row on a domain that no longer qualifies (legacy
    // fake.edu.de etc.) can never confirm — request a code for a real
    // university inbox instead. No fallback to the stored normalized
    // email for a rejected domain.
    if (!classified.ok) {
      return NextResponse.json(
        { error: "Request a verification code first." },
        { status: 400 },
      );
    }
    const normalizedEmail =
      existing.normalized_email ?? classified.normalizedEmail;
    if (!normalizedEmail) {
      return NextResponse.json(
        { error: "Request a verification code first." },
        { status: 400 },
      );
    }
    const free = resolveFreeUntil(existing.free_semester_ends_at, now);
    const { data, error } = await admin.rpc("student_confirm_code", {
      p_user_id: userId,
      p_email: email,
      p_normalized_email: normalizedEmail,
      p_code_hash: hashStudentCode(userId, email, code, serviceKey),
      p_now: now.toISOString(),
      p_expires_at: addMonths(now, 12).toISOString(),
      p_free_until_candidate: free.freeUntil,
    });
    if (error || !data) {
      console.error("student confirm rpc failed", error?.message);
      return NextResponse.json(
        { error: "Student verification is unavailable right now." },
        { status: 503 },
      );
    }
    const result = data as ConfirmRpcResult;
    switch (result.outcome) {
      case "verified":
        return verifiedResponse(result);
      case "wrong":
        return NextResponse.json(
          {
            error: "That code didn't match. Check the email and try again.",
            attemptsRemaining: result.attempts_remaining ?? null,
          },
          { status: 400 },
        );
      case "locked":
        return NextResponse.json(
          {
            error:
              "Too many wrong codes. Request a new code later — verification is paused for this account.",
          },
          { status: 429 },
        );
      case "expired":
        return NextResponse.json(
          { error: "That code has expired. Request a new one." },
          { status: 400 },
        );
      case "stale":
        return NextResponse.json(
          {
            error:
              "A newer code was requested for a different email. Use the latest code, or request a new one.",
          },
          { status: 409 },
        );
      case "email_taken":
        return NextResponse.json({ error: EMAIL_TAKEN_ERROR }, { status: 409 });
      case "no_code":
      default:
        return NextResponse.json(
          { error: "Request a verification code first." },
          { status: 400 },
        );
    }
  }

  return NextResponse.json({ error: "Unknown action." }, { status: 400 });
}
