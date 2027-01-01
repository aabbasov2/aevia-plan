import { NextResponse } from "next/server";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import { resolvePlanId, type PlanId } from "@/lib/billing";
import { storedStudentEmailStillQualifies } from "@/lib/student-verification";
import { createClient } from "@/lib/supabase/server";

type GuardResult =
  | { response: NextResponse; userId?: undefined; plan?: undefined; accountCreatedAt?: undefined }
  | { response?: undefined; userId: string; plan: PlanId; accountCreatedAt?: string };

/**
 * Auth + CSRF origin check + per-minute burst bucket.
 * With `resolvePlan`, also resolves the AI plan tier from server-side
 * billing/student records (Free on any lookup failure).
 */
export async function requireApiUser(
  request: Request,
  bucket: string,
  limit = 30,
  options: { failClosed?: boolean; resolvePlan?: boolean } = {},
): Promise<GuardResult> {
  // CSRF defence: reject state-changing requests whose Origin host differs
  // from the request host. Requests without an Origin header pass through.
  if (!["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) {
    const origin = request.headers.get("origin");
    if (!origin) {
      // Browsers always send Origin on POST fetch/form; missing Origin on a
      // state-changing request is not a browser session we should trust.
      return { response: NextResponse.json({ error: "Request origin not allowed." }, { status: 403 }) };
    }
    if (origin) {
      let originHost = "";
      try {
        originHost = new URL(origin).host;
      } catch {
        originHost = "";
      }
      if (!originHost || originHost !== new URL(request.url).host) {
        return { response: NextResponse.json({ error: "Request origin not allowed." }, { status: 403 }) };
      }
    }
  }

  let userId = "";
  let accountCreatedAt: string | undefined;
  let plan: PlanId = "free";
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return { response: NextResponse.json({ error: "Sign in to use Aevia." }, { status: 401 }) };
    }
    userId = data.user.id;
    accountCreatedAt = data.user.created_at;
    if (options.resolvePlan) {
      plan = await resolveUserPlan(supabase, userId);
    }
  } catch {
    return { response: NextResponse.json({ error: "Aevia is not configured yet." }, { status: 503 }) };
  }

  // Key on the user only: including IP would grant a fresh quota per IP.
  const key = `${bucket}:${userId}`;
  const result = await checkSharedRateLimit(key, limit, 60_000, {
    failClosed: options.failClosed,
  });
  if (!result.allowed) {
    return {
      response: NextResponse.json(
        { error: "Too many requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
      ),
    };
  }
  return { userId, plan, accountCreatedAt };
}

/**
 * Single aggregate AI burst bucket: 10 AI calls/minute/user across ALL AI
 * routes (spec), fail-closed if the shared limiter is configured but down,
 * with the plan tier resolved for quota checks. Previously each route had
 * its own bucket totalling ~120/min.
 */
export async function requireAiUser(request: Request): Promise<GuardResult> {
  return requireApiUser(request, "ai", 10, { failClosed: true, resolvePlan: true });
}

async function resolveUserPlan(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<PlanId> {
  try {
    const billingWithMode = await supabase
      .from("billing_customers")
      .select("plan,status,current_period_start,current_period_end,last_paid_at,billing_mode")
      .eq("user_id", userId)
      .maybeSingle();
    const billing = billingWithMode.error
      ? await supabase
          .from("billing_customers")
          .select("plan,status,current_period_start,current_period_end,last_paid_at")
          .eq("user_id", userId)
          .maybeSingle()
      : billingWithMode;
    const [student] = await Promise.all([
      supabase
        .from("student_verifications")
        .select("status,expires_at,free_semester_ends_at,university_email")
        .eq("user_id", userId)
        .maybeSingle(),
    ]);
    // Missing tables (migration not applied yet) or RLS errors land here as
    // error objects: fall back to Free caps rather than failing the request
    // or, worse, defaulting to a wider allowance.
    return resolvePlanId({
      billingPlan: billing.data?.plan,
      billingStatus: billing.data?.status,
      currentPeriodStart: billing.data?.current_period_start,
      currentPeriodEnd: billing.data?.current_period_end,
      lastPaidAt: billing.data?.last_paid_at,
      studentVerified: student.data?.status === "verified",
      studentExpiresAt: student.data?.expires_at,
      studentFreeUntil: student.data?.free_semester_ends_at,
      billingMode: (billing.data as { billing_mode?: string | null } | null)?.billing_mode,
      // H3: unset/garbage BILLING_TEST_MODE => null => explicit-mode
      // billing rows are quarantined in resolvePlanId (fail closed),
      // never trusted because the mode is unknown.
      expectedBillingMode:
        process.env.BILLING_TEST_MODE === "true" ? "test"
        : process.env.BILLING_TEST_MODE === "false" ? "live" : null,
      // H2: re-validate the stored domain against today's gate; a
      // legacy verified fake domain grants no Student cap.
      studentDomainValid: storedStudentEmailStillQualifies(
        student.data?.university_email,
      ),
    });
  } catch {
    return "free";
  }
}
