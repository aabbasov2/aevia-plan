import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { createGoogleAdminClient } from "@/lib/google-calendar-server";
import { billingExportMetadata, googleExportMetadata } from "@/lib/account-export";
import { analyticsAdmin } from "@/lib/analytics-server";

// GDPR export v2: server-side, RLS-scoped reads of every user table.
// Google tokens and billing identifiers are never included.
const TABLES = [
  "tasks", "calendar_events", "commitments", "thoughts", "captured_distractions",
  "inbox_items", "focus_sessions", "assistant_messages", "alpha_feedback",
  "user_preferences", "student_verifications", "ai_usage_counters",
] as const;

export async function GET(request: Request) {
  const guard = await requireApiUser(request, "account-export", 5);
  if (guard.response) return guard.response;
  const userId = guard.userId!;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  const data: Record<string, unknown> = {};
  const unavailable: string[] = [];
  for (const table of TABLES) {
    const { data: rows, error } = await supabase.from(table).select("*").eq("user_id", userId);
    if (error) {
      // Table may not exist before its migration lands; say so, don't fake it.
      unavailable.push(table);
      data[table] = [];
    } else {
      data[table] = rows ?? [];
    }
  }

  // product_events is service-role-only; export own rows explicitly.
  try {
    const admin = analyticsAdmin();
    if (!admin) throw new Error("unconfigured");
    const { data: rows, error } = await admin.from("product_events")
      .select("event, props, created_at").eq("user_id", userId).limit(10000);
    if (error) throw error;
    data.product_events = rows ?? [];
  } catch { unavailable.push("product_events"); data.product_events = []; }

  const { data: profile } = await supabase.from("profiles").select("display_name, timezone, created_at").eq("id", userId).maybeSingle();
  const { data: billing } = await supabase.from("billing_customers").select("plan, status, current_period_end").eq("user_id", userId).maybeSingle();

  let google: ReturnType<typeof googleExportMetadata> = { connected: false };
  try {
    const { data: conn } = await createGoogleAdminClient()
      .from("google_calendar_connections")
      .select("google_email, token_scope, created_at")
      .eq("user_id", userId)
      .maybeSingle();
    google = googleExportMetadata(conn as Record<string, unknown> | null);
  } catch {
    unavailable.push("google_calendar_connections");
  }

  return NextResponse.json({
    format: "aevia-data-export",
    version: 2,
    exportedAt: new Date().toISOString(),
    account: { id: userId, email: user?.email ?? null, displayName: profile?.display_name ?? null, timezone: profile?.timezone ?? null },
    ...data,
    billing: billingExportMetadata(billing as Record<string, unknown> | null),
    googleCalendar: google,
    unavailableTables: unavailable,
    notes: [
      "Full server export of your Aevia account data.",
      "Passwords, Google OAuth tokens, and other credentials are never included.",
    ],
  });
}
