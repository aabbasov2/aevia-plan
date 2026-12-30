import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { stripeTestConfig } from "@/lib/stripe-billing";
import { membershipState, usageSummary } from "@/lib/membership";
import { readAiUsageTotals } from "@/lib/analytics-server";
import { counterStore } from "@/lib/shared-rate-limit";
import { storedStudentEmailStillQualifies } from "@/lib/student-verification";

export async function GET(request: Request) {
  const guard = await requireApiUser(request, "billing-status", 30);
  if (guard.response) return guard.response;
  const supabase = await createClient();
  const config = stripeTestConfig();
  const billingColumns = "plan,status,current_period_start,current_period_end,last_paid_at,stripe_customer_id,created_at";
  const billingWithMode = await supabase.from("billing_customers").select(`${billingColumns},billing_mode`).eq("user_id", guard.userId!).maybeSingle();
  const billingRaw = billingWithMode.error
    ? (await supabase.from("billing_customers").select(billingColumns).eq("user_id", guard.userId!).maybeSingle()).data
    : billingWithMode.data;
  // Explicit mode-mismatch row (e.g. test row in live) is quarantined: it
  // must not present as a live paid plan or a usable billing account.
  // H3 fail-closed: the expected mode comes from BILLING_TEST_MODE alone;
  // when it is unset/garbage the mode is unknown and an explicit-mode row
  // is quarantined rather than trusted (legacy null-mode rows are the
  // migration-202612300002 audit's launch gate, not code's to guess).
  const expectedMode = process.env.BILLING_TEST_MODE === "true" ? "test"
    : process.env.BILLING_TEST_MODE === "false" ? "live" : null;
  const storedMode = (billingRaw as { billing_mode?: string | null } | null)?.billing_mode;
  const modeMismatch = (storedMode === "test" || storedMode === "live") &&
    storedMode !== expectedMode;
  const billing = modeMismatch ? null : billingRaw;
  const [{ data: student }, { data: profile }] = await Promise.all([
    supabase.from("student_verifications").select("status,expires_at,free_semester_ends_at,university_email").eq("user_id", guard.userId!).maybeSingle(),
    supabase.from("profiles").select("created_at").eq("id", guard.userId!).maybeSingle(),
  ]);
  const now = new Date();
  const state = membershipState({ billingPlan: billing?.plan, billingStatus: billing?.status, currentPeriodStart: billing?.current_period_start, currentPeriodEnd: billing?.current_period_end, lastPaidAt: billing?.last_paid_at, studentVerified: student?.status === "verified", studentExpiresAt: student?.expires_at, studentFreeUntil: student?.free_semester_ends_at, billingMode: (billingRaw as { billing_mode?: string | null } | null)?.billing_mode, expectedBillingMode: expectedMode, studentDomainValid: storedStudentEmailStillQualifies(student?.university_email) }, now);
  let aiUsed: number | null = null; let dailyUsed: number | null = null;
  // Durable ledger first: ai_usage_counters is written on every billed
  // AI call (lib/ai-provider.ts -> record_ai_usage) and survives instance
  // churn. The quota counter store is per-instance memory whenever
  // Upstash is unconfigured, so reading it here showed 0 used after
  // real AI calls served by another instance (Aziz live test 30 Dec).
  // The counter store remains the fallback when the ledger is
  // unavailable (no service-role key / read failure).
  const ledger = await readAiUsageTotals(guard.userId!, now);
  if (ledger) {
    aiUsed = ledger.monthUnits; dailyUsed = ledger.dayUnits;
  } else {
    try {
      const store = counterStore();
      [aiUsed, dailyUsed] = await Promise.all([
        store.get(`aevia:ai:quota:month:${guard.userId}:${now.toISOString().slice(0,7)}`),
        store.get(`aevia:ai:quota:day:${guard.userId}:${now.toISOString().slice(0,10)}`),
      ]);
      aiUsed ??= 0; dailyUsed ??= 0;
    } catch { aiUsed = null; dailyUsed = null; }
  }
  return NextResponse.json({
    billingEnabled: Boolean(config), billingMode: config?.mode ?? null, testModeEnabled: config?.mode === "test", billingModeMismatch: modeMismatch, plusMonthlyEnabled: Boolean(config?.pricePlusMonthly),
    plan: billing?.plan ?? "free", effectivePlan: state.effectivePlan, planName: state.planName,
    status: billing?.status ?? "none", currentPeriodEnd: billing?.current_period_end ?? null,
    hasBillingAccount: Boolean(billing?.stripe_customer_id), studentVerified: student?.status === "verified" && storedStudentEmailStillQualifies(student?.university_email) && Boolean(student?.expires_at) && Date.parse(student!.expires_at) > now.getTime(),
    studentExpiresAt: student?.expires_at ?? null, studentFreeUntil: student?.free_semester_ends_at ?? null, studentFreeActive: state.studentFreeActive, studentCanPay: state.studentCanPay, studentEmail: student?.university_email ?? null, studentPaid: state.studentPaid,
    billingInterval: state.billingInterval, memberSince: profile?.created_at ?? billing?.created_at ?? null,
    aiUsed, aiCap: state.aiCap, aiLeft: usageSummary(aiUsed, state.aiCap)?.left ?? null,
    dailyUsed, dailySubCap: state.dailySubCap,
    resetAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()+1, 1)).toISOString(),
    withdrawalEligible: state.withdrawalEligible, withdrawalDeadline: state.withdrawalDeadline,
    withdrawalDaysLeft: state.withdrawalDaysLeft,
  });
}
