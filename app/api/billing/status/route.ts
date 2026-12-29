import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { stripeTestConfig } from "@/lib/stripe-billing";
import { membershipState, usageSummary } from "@/lib/membership";
import { counterStore } from "@/lib/shared-rate-limit";

export async function GET(request: Request) {
  const guard = await requireApiUser(request, "billing-status", 30);
  if (guard.response) return guard.response;
  const supabase = await createClient();
  const [{ data: billing }, { data: student }, { data: profile }] = await Promise.all([
    supabase.from("billing_customers").select("plan,status,current_period_start,current_period_end,last_paid_at,stripe_customer_id,created_at").eq("user_id", guard.userId!).maybeSingle(),
    supabase.from("student_verifications").select("status,expires_at,free_semester_ends_at,university_email").eq("user_id", guard.userId!).maybeSingle(),
    supabase.from("profiles").select("created_at").eq("id", guard.userId!).maybeSingle(),
  ]);
  const now = new Date();
  const state = membershipState({ billingPlan: billing?.plan, billingStatus: billing?.status, currentPeriodStart: billing?.current_period_start, currentPeriodEnd: billing?.current_period_end, lastPaidAt: billing?.last_paid_at, studentVerified: student?.status === "verified", studentExpiresAt: student?.expires_at, studentFreeUntil: student?.free_semester_ends_at }, now);
  let aiUsed: number | null = null; let dailyUsed: number | null = null;
  try {
    const store = counterStore();
    [aiUsed, dailyUsed] = await Promise.all([
      store.get(`aevia:ai:quota:month:${guard.userId}:${now.toISOString().slice(0,7)}`),
      store.get(`aevia:ai:quota:day:${guard.userId}:${now.toISOString().slice(0,10)}`),
    ]);
    aiUsed ??= 0; dailyUsed ??= 0;
  } catch { aiUsed = null; dailyUsed = null; }
  const config = stripeTestConfig();
  return NextResponse.json({
    billingEnabled: Boolean(config), billingMode: config?.mode ?? null, testModeEnabled: Boolean(config), plusMonthlyEnabled: Boolean(config?.pricePlusMonthly),
    plan: billing?.plan ?? "free", effectivePlan: state.effectivePlan, planName: state.planName,
    status: billing?.status ?? "none", currentPeriodEnd: billing?.current_period_end ?? null,
    hasBillingAccount: Boolean(billing?.stripe_customer_id), studentVerified: student?.status === "verified",
    studentExpiresAt: student?.expires_at ?? null, studentFreeUntil: student?.free_semester_ends_at ?? null, studentFreeActive: state.studentFreeActive, studentCanPay: state.studentCanPay, studentEmail: student?.university_email ?? null, studentPaid: state.studentPaid,
    billingInterval: state.billingInterval, memberSince: profile?.created_at ?? billing?.created_at ?? null,
    aiUsed, aiCap: state.aiCap, aiLeft: usageSummary(aiUsed, state.aiCap)?.left ?? null,
    dailyUsed, dailySubCap: state.dailySubCap,
    resetAt: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth()+1, 1)).toISOString(),
    withdrawalEligible: state.withdrawalEligible, withdrawalDeadline: state.withdrawalDeadline,
    withdrawalDaysLeft: state.withdrawalDaysLeft,
  });
}
