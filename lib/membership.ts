import { PLANS, resolvePlanId, type PlanId } from "./billing.ts";

export type MembershipInput = {
  billingPlan?: string | null; billingStatus?: string | null;
  currentPeriodStart?: string | null; currentPeriodEnd?: string | null;
  lastPaidAt?: string | null; studentVerified?: boolean; studentExpiresAt?: string | null; studentFreeUntil?: string | null;
  billingMode?: string | null; expectedBillingMode?: "test" | "live" | null;
  // H2: stored university_email re-validated against today's domain gate
  // (server-side, lib/student-verification.ts). Explicit false = legacy
  // fake-domain row: no free month, no pay button, effective plan Free.
  studentDomainValid?: boolean;
};
export function membershipState(input: MembershipInput, now = new Date()) {
  const effectivePlan = resolvePlanId({ billingPlan: input.billingPlan, billingStatus: input.billingStatus, currentPeriodStart: input.currentPeriodStart, currentPeriodEnd: input.currentPeriodEnd, lastPaidAt: input.lastPaidAt, studentVerified: input.studentVerified, studentExpiresAt: input.studentExpiresAt, studentFreeUntil: input.studentFreeUntil, billingMode: input.billingMode, expectedBillingMode: input.expectedBillingMode, studentDomainValid: input.studentDomainValid }, now);
  const paid = input.lastPaidAt ? Date.parse(input.lastPaidAt) : NaN;
  const withdrawalDeadline = Number.isFinite(paid) ? new Date(paid + 14*86400000) : null;
  const withdrawalEligible = Boolean(withdrawalDeadline && (effectivePlan !== "free" || (input.billingStatus === "past_due" && Boolean(input.billingPlan))) && now <= withdrawalDeadline);
  const start = input.currentPeriodStart ? Date.parse(input.currentPeriodStart) : NaN;
  const end = input.currentPeriodEnd ? Date.parse(input.currentPeriodEnd) : NaN;
  const periodDays = Number.isFinite(start) && Number.isFinite(end) ? Math.round((end-start)/86400000) : null;
  const billingInterval = effectivePlan === "plus" ? (periodDays && periodDays < 60 ? "month" : "year") : effectivePlan === "student" ? "semester" : null;
  const studentPaid = input.billingPlan === "student" && input.billingStatus === "active" && Boolean(input.currentPeriodEnd && Date.parse(input.currentPeriodEnd) > now.getTime());
  const studentDomainOk = input.studentDomainValid !== false;
  const studentFreeActive = Boolean(studentDomainOk && input.studentVerified && input.studentExpiresAt && Date.parse(input.studentExpiresAt) > now.getTime() && input.studentFreeUntil && Date.parse(input.studentFreeUntil) > now.getTime());
  const studentCanPay = Boolean(studentDomainOk && input.studentVerified && !studentPaid && input.studentExpiresAt && Date.parse(input.studentExpiresAt) > now.getTime() && input.studentFreeUntil && Date.parse(input.studentFreeUntil) <= now.getTime());
  return { effectivePlan, planName: PLANS[effectivePlan].name, aiCap: PLANS[effectivePlan].aiMonthlyCap, dailySubCap: PLANS[effectivePlan].aiDailySubCap,
    billingInterval, studentPaid, studentFreeActive, studentCanPay, withdrawalDeadline: withdrawalDeadline?.toISOString() ?? null, withdrawalEligible,
    withdrawalDaysLeft: withdrawalEligible && withdrawalDeadline ? Math.max(0, Math.ceil((withdrawalDeadline.getTime()-now.getTime())/86400000)) : 0 };
}
export function usageSummary(used: number | null, cap: number) {
  if (used === null) return null;
  const safe = Math.max(0, Math.min(cap, used));
  return { used: safe, left: cap-safe, percent: cap ? Math.round(safe/cap*100) : 0 };
}
export type { PlanId };
