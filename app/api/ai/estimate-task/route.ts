import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { capEstimate, isJsonObjectText, isUsableEstimateOutput, sanitizeEstimateDeadline, validTimeZone } from "@/lib/ai-parse";
import { DUPLICATE_RESPONSE_HEADER } from "@/lib/ai-idempotency";
import { reserveAiCall, reserveAnonAiAttempt } from "@/lib/ai-quota";
import { bodyTooLarge, trustedClientIp, turnstileConfigured, verifyTurnstileToken } from "@/lib/ai-request";
import { releaseAiSpendReserve, reserveAiSpend } from "@/lib/ai-spend";
import { resolvePlanId, type PlanId } from "@/lib/billing";
import { generateAiContent } from "@/lib/ai-provider";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import { storedStudentEmailStillQualifies } from "@/lib/student-verification";
import { createClient } from "@/lib/supabase/server";
import { deterministicEstimate, sanitizeEstimate } from "@/lib/task-estimate";

export const maxDuration = 30;

const MAX_BODY_BYTES = 16 * 1024;

/**
 * Read the request body with a hard byte cap enforced WHILE streaming
 * (wave-3, QA AI cluster). The Content-Length pre-check alone is
 * bypassed by chunked transfer-encoding, which sends no length; here
 * the stream is cancelled the moment the cap is exceeded, so an
 * oversized body is never fully buffered or parsed.
 */
async function readBodyWithCap(request: Request, maxBytes: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) {
    const text = await request.text();
    return new TextEncoder().encode(text).length > maxBytes ? null : text;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder().decode(merged);
}
const schema = { type: "OBJECT", properties: {
  title: { type: "STRING" }, durationMinutes: { type: "INTEGER" },
  sessionMinutes: { type: "INTEGER" }, deadline: { type: "STRING" },
  confidence: { type: "NUMBER" }, rationale: { type: "STRING" },
}, required: ["title", "durationMinutes", "sessionMinutes", "deadline", "confidence", "rationale"] } as const;

/**
 * Signup/onboarding estimate. The user often gives no length ("finish essay
 * by Friday") — AI estimates duration/sessions/deadline, shown editable with
 * confidence. Caps: signed-in users burn their resolved tier quota
 * (reserveAiCall, incl. €50 spend ceiling) plus the shared 10/min AI burst
 * bucket; anonymous signup is trusted-IP-limited (3/day), deduped by
 * Idempotency-Key, Turnstile-verified when TURNSTILE_SECRET_KEY is
 * configured, and bounded by the anon sub-ceiling (€2/day, €10/month
 * defaults) inside the global ceiling — rotating IPs cannot burn the
 * whole €50. Cap/provider failures return the deterministic fallback
 * with 200 — signup never blocks on AI, and unverified anon traffic
 * never gets AI spend. The one exception is an idempotency conflict
 * (duplicate/in-flight key): that returns 409 with the fallback body
 * (QA P1 #8). A 200 would mark the client intent completed, so a third
 * click would mint a fresh key and could charge again while the first
 * request is still running.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  let originHost = "";
  try { originHost = origin ? new URL(origin).host : ""; } catch { originHost = ""; }
  if (!originHost || originHost !== new URL(request.url).host) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  // Fast path only: a declared oversize length is rejected without
  // reading, but the streaming cap in readBodyWithCap is the actual
  // enforcement — Content-Length can be absent (chunked) or lying.
  if (bodyTooLarge(request.headers, MAX_BODY_BYTES)) {
    return NextResponse.json({ error: "Send a task description." }, { status: 400 });
  }
  const rawBody = await readBodyWithCap(request, MAX_BODY_BYTES).catch(() => null);
  if (rawBody === null) {
    return NextResponse.json({ error: "Send a task description." }, { status: 400 });
  }
  let body: { text?: unknown; timeZone?: unknown; turnstileToken?: unknown };
  try { body = (JSON.parse(rawBody) as typeof body) ?? {}; } catch { return NextResponse.json({ error: "Send a task description." }, { status: 400 }); }
  // Server idempotency scope: this route + the exact request body.
  // The same client key replayed with a different body (or against a
  // different route) is a different request, never a false duplicate.
  const idempotencyScope = `estimate-task:${createHash("sha256").update(rawBody).digest("hex")}`;
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 200) : "";
  if (!text) return NextResponse.json({ error: "Describe the task first." }, { status: 400 });
  const tz = validTimeZone(body.timeZone);
  const fallback = capEstimate(deterministicEstimate(text, new Date(), tz));
  if (!process.env.OPENAI_API_KEY) return NextResponse.json(fallback);

  const reservedAt = new Date();
  let userId = "";
  let plan: PlanId = "free";
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    userId = data.user?.id ?? "";
    if (userId) plan = await resolveEstimatePlan(supabase, userId);
  } catch { /* anonymous */ }
  let spendReserve = 0; let refund = async () => {};
  let spendScope: "account" | "anon" = "account";
  // Once the provider attempt is cost-recorded, refund must not release
  // the spend reserve again (double-release undercounts the €50 ceiling).
  let spendRecorded = false; let markSpendRecorded = () => { spendRecorded = true; };
  if (userId) {
    const burst = await checkSharedRateLimit(`ai:${userId}`, 10, 60_000, { failClosed: true });
    if (!burst.allowed || (process.env.NODE_ENV === "production" && !burst.shared)) return NextResponse.json(fallback);
    const r = await reserveAiCall({
      userId, plan,
      idempotencyKey: request.headers.get("idempotency-key"),
      idempotencyScope,
    });
    if (!r.allowed) {
      if (r.status === 409) {
        return NextResponse.json(
          { ...fallback, duplicate: true, error: r.body.error },
          {
            status: 409,
            headers: {
              "Retry-After": String(r.retryAfterSeconds),
              [DUPLICATE_RESPONSE_HEADER]: "true",
            },
          },
        );
      }
      return NextResponse.json(fallback);
    }
    spendReserve = r.spendReserveMicroEur; refund = r.refund; markSpendRecorded = r.markSpendRecorded;
  } else {
    spendScope = "anon";
    const ip = trustedClientIp(request.headers);
    if (turnstileConfigured()) {
      const token = request.headers.get("x-turnstile-token") ?? body.turnstileToken;
      if (!(await verifyTurnstileToken(token, ip))) return NextResponse.json(fallback);
    }
    // IP quota (3/day) + Idempotency-Key dedupe as ONE releasable
    // reservation (wave-3): the old fire-and-forget rate-limit checks
    // burned both on a provider failure, so an anon retry after a
    // failure was denied while the signed-in path refunded cleanly.
    const anon = await reserveAnonAiAttempt({
      ip,
      limit: 3,
      idempotencyKey: request.headers.get("idempotency-key"),
      idempotencyScope,
    });
    if (!anon.allowed) {
      if (anon.duplicate) {
        return NextResponse.json(
          { ...fallback, duplicate: true, error: "This AI request was already submitted. Wait for it to finish, then try a new request." },
          {
            status: 409,
            headers: { "Retry-After": String(anon.retryAfterSeconds), [DUPLICATE_RESPONSE_HEADER]: "true" },
          },
        );
      }
      return NextResponse.json(fallback);
    }
    const spend = await reserveAiSpend({ scope: "anon", now: reservedAt });
    if (!spend.allowed) {
      // No provider attempt happens: give the IP unit + dedupe back.
      await anon.release();
      return NextResponse.json(fallback);
    }
    spendReserve = spend.reserveMicro;
    // Provider failure / unusable output: the anon attempt is given
    // back (IP quota + dedupe) exactly like the signed-in refund
    // releases its idempotency key; the spend reserve is released too
    // unless the provider already recorded spend against it.
    refund = async () => { await anon.release(); if (spendRecorded) return; try { await releaseAiSpendReserve(spendReserve, { now: reservedAt, scope: "anon" }); } catch { /* fail-closed */ } };
  }
  try {
    const response = await generateAiContent({
      systemInstruction: { parts: [{ text: [
        "Estimate how long a working student's task really takes. The user may not give a length — estimating is your job.",
        "Return total durationMinutes (realistic, include research/drafting/editing passes for writing), sessionMinutes 25-90, deadline as ISO datetime in the user's timezone or empty string if none stated, confidence 0-1 (low when vague), and a one-sentence rationale naming your assumption.",
        "If the user states a duration or deadline, keep it exactly and set confidence high. Never invent a deadline that was not stated.",
      ].join(" ") }] },
      contents: [{ role: "user", parts: [{ text: `Now: ${new Date().toISOString()}\nTimezone: ${tz}\nTask: ${text}` }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.1, maxOutputTokens: 400 },
    }, { route: "estimate-task", spendReserveMicroEur: spendReserve, spendScope, userId, onSpendRecorded: markSpendRecorded, validateText: isJsonObjectText });
    if (!response.ok) { await refund(); return NextResponse.json(fallback); }
    const payload = await response.json();
    const raw = payload.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
    const parsed = JSON.parse(raw);
    // Parseable-but-useless (e.g. {}): refund and serve the honest
    // fallback instead of stamping fallback values as source:"ai".
    if (!isUsableEstimateOutput(parsed)) { await refund(); return NextResponse.json(fallback); }
    // Explicit user-stated duration/deadline always wins over the model.
    if (fallback.confidence >= 0.9) parsed.durationMinutes = fallback.durationMinutes;
    const estimate = capEstimate(sanitizeEstimate(parsed, fallback));
    estimate.deadline = fallback.deadline ?? sanitizeEstimateDeadline(parsed.deadline);
    return NextResponse.json(estimate);
  } catch { await refund(); return NextResponse.json(fallback); }
}

/**
 * Tier resolution mirroring requireAiUser (lib/api-guard.ts), which the
 * anon-capable estimate route cannot use. Free on any lookup failure —
 * never a wider allowance than the records prove. (Previously this
 * route hardcoded plan:"free", capping Plus/Student onboarding at 15.)
 */
async function resolveEstimatePlan(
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
    const student = await supabase
      .from("student_verifications")
      .select("status,expires_at,free_semester_ends_at,university_email")
      .eq("user_id", userId)
      .maybeSingle();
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
      expectedBillingMode:
        process.env.BILLING_TEST_MODE === "true" ? "test"
        : process.env.BILLING_TEST_MODE === "false" ? "live" : null,
      studentDomainValid: storedStudentEmailStillQualifies(student.data?.university_email),
    });
  } catch {
    return "free";
  }
}
