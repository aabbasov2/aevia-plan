import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { stripeTestConfig } from "@/lib/stripe-billing";

export async function GET(request: Request) {
  const guard = await requireApiUser(request, "billing-status", 30);
  if (guard.response) return guard.response;
  const supabase = await createClient();
  const [{ data: billing }, { data: student }] = await Promise.all([
    supabase.from("billing_customers").select("plan,status,current_period_end,stripe_customer_id")
      .eq("user_id", guard.userId!).maybeSingle(),
    supabase.from("student_verifications").select("status,expires_at")
      .eq("user_id", guard.userId!).maybeSingle(),
  ]);
  const config = stripeTestConfig();
  return NextResponse.json({
    testModeEnabled: Boolean(config),
    plusMonthlyEnabled: Boolean(config?.pricePlusMonthly),
    plan: billing?.plan ?? "free",
    status: billing?.status ?? "none",
    currentPeriodEnd: billing?.current_period_end ?? null,
    hasBillingAccount: Boolean(billing?.stripe_customer_id),
    studentVerified: student?.status === "verified",
    studentExpiresAt: student?.expires_at ?? null,
  });
}
