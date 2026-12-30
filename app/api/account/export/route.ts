import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { createGoogleAdminClient } from "@/lib/google-calendar-server";
import { billingExportMetadata, googleExportMetadata } from "@/lib/account-export";
import { analyticsAdmin } from "@/lib/analytics-server";

// GDPR export v3: every user table, paginated past PostgREST's row cap,
// with an explicit completeness verdict. Tables the authenticated role
// cannot read (ai_usage_counters is service-role-only; student_verifications
// grants safe columns only, so select("*") is permission-denied) are read
// via the service role with explicit safe column lists — code_hash and
// other credential material never leave the server. If anything is
// unavailable or truncated, `complete` is false and the notes say so;
// the payload never claims to be full when it is not.
const PAGE_SIZE = 1000;
const MAX_ROWS_PER_TABLE = 50_000;

// RLS-scoped tables (authenticated select grant exists), stable order col.
const RLS_TABLES = [
  ["tasks", "id"], ["calendar_events", "id"], ["commitments", "id"],
  ["thoughts", "id"], ["captured_distractions", "id"], ["inbox_items", "id"],
  ["focus_sessions", "id"], ["assistant_messages", "id"],
  ["alpha_feedback", "id"], ["user_preferences", "user_id"],
] as const;
// Service-role-only / column-restricted tables, explicit safe columns.
const ADMIN_TABLES = [
  ["student_verifications",
    "university_email, institution_domain, status, verified_at, expires_at, created_at, free_semester_ends_at",
    "user_id"],
  ["ai_usage_counters",
    "day, count, calls, input_tokens, output_tokens, cost_micro_eur",
    "day"],
  ["product_events", "event, props, created_at", "id"],
  // Free-month tombstone + code-send ledger are personal data and must be
  // in the export for `complete` to mean anything (safe columns only).
  ["student_free_month_claims", "normalized_email, free_until, claimed_at", "claimed_at"],
  ["student_code_sends", "normalized_email, sent_at", "sent_at"],
] as const;

type PageResult = { rows: unknown[]; truncated: boolean; error: boolean };

// Minimal structural type so RLS and service-role clients share the pager.
type Queryable = {
  from: (table: string) => {
    select: (cols: string) => {
      eq: (col: string, val: string) => {
        order: (col: string, opts: { ascending: boolean }) => {
          range: (from: number, to: number) => PromiseLike<{
            data: unknown[] | null; error: { message: string } | null;
          }>;
        };
      };
    };
  };
};

async function fetchAllRows(
  client: Queryable, table: string, columns: string, orderCol: string, userId: string,
): Promise<PageResult> {
  const rows: unknown[] = [];
  for (let offset = 0; offset <= MAX_ROWS_PER_TABLE; offset += PAGE_SIZE) {
    const { data, error } = await client.from(table).select(columns)
      .eq("user_id", userId).order(orderCol, { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) return { rows: [], truncated: false, error: true };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return { rows, truncated: false, error: false };
    if (rows.length > MAX_ROWS_PER_TABLE) {
      return { rows: rows.slice(0, MAX_ROWS_PER_TABLE), truncated: true, error: false };
    }
  }
  return { rows: rows.slice(0, MAX_ROWS_PER_TABLE), truncated: true, error: false };
}

export async function GET(request: Request) {
  const guard = await requireApiUser(request, "account-export", 5);
  if (guard.response) return guard.response;
  const userId = guard.userId!;
  const supabase = await createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();

  const data: Record<string, unknown> = {};
  const unavailable: string[] = [];
  const truncatedTables: string[] = [];
  const tableCounts: Record<string, number> = {};
  const record = (table: string, result: PageResult) => {
    if (result.error) {
      unavailable.push(table);
      data[table] = [];
      tableCounts[table] = 0;
      return;
    }
    data[table] = result.rows;
    tableCounts[table] = result.rows.length;
    if (result.truncated) truncatedTables.push(table);
  };

  for (const [table, orderCol] of RLS_TABLES) {
    record(table, await fetchAllRows(supabase as unknown as Queryable, table, "*", orderCol, userId));
  }

  const admin = analyticsAdmin();
  for (const [table, columns, orderCol] of ADMIN_TABLES) {
    if (!admin) {
      record(table, { rows: [], truncated: false, error: true });
      continue;
    }
    record(table, await fetchAllRows(admin as unknown as Queryable, table, columns, orderCol, userId));
  }

  const { data: profile, error: profileError } = await supabase.from("profiles")
    .select("display_name, timezone, created_at, updated_at").eq("id", userId).maybeSingle();
  if (profileError) unavailable.push("profiles");
  const { data: billing, error: billingError } = await supabase.from("billing_customers")
    .select("plan, status, current_period_end, stripe_customer_id, stripe_subscription_id, last_paid_at")
    .eq("user_id", userId).maybeSingle();
  if (billingError) unavailable.push("billing_customers");

  let google: ReturnType<typeof googleExportMetadata> = { connected: false };
  try {
    const { data: conn, error: googleError } = await createGoogleAdminClient()
      .from("google_calendar_connections")
      .select("google_email, token_scope, created_at")
      .eq("user_id", userId)
      .maybeSingle();
    if (googleError) throw googleError;
    google = googleExportMetadata(conn as Record<string, unknown> | null);
  } catch {
    unavailable.push("google_calendar_connections");
  }

  if (userError || !user) unavailable.push("account_identity");
  const complete = unavailable.length === 0 && truncatedTables.length === 0;
  const metadata = (user?.user_metadata ?? {}) as Record<string, unknown>;
  const appMetadata = (user?.app_metadata ?? {}) as Record<string, unknown>;
  const notes = [
    complete
      ? "Complete server export of your Aevia account data."
      : `This export is INCOMPLETE. Unavailable: ${unavailable.join(", ") || "none"}. ` +
        `Truncated at ${MAX_ROWS_PER_TABLE} rows: ${truncatedTables.join(", ") || "none"}. ` +
        "Contact privacy@aeviaplan.com for the missing data.",
    "Passwords, Google OAuth tokens, student verification codes, and other credentials are never included.",
    "Billing includes plan/status/period end and Stripe customer/subscription references; invoices are available from Stripe receipts.",
    "Data stored only on a device (unsynced drafts) is not in this server export.",
  ];

  return NextResponse.json({
    format: "aevia-data-export",
    version: 3,
    exportedAt: new Date().toISOString(),
    complete,
    unavailableTables: unavailable,
    truncatedTables,
    tableCounts,
    account: {
      id: userId,
      email: user?.email ?? null,
      displayName: profile?.display_name ?? null,
      timezone: profile?.timezone ?? null,
      profileCreatedAt: profile?.created_at ?? null,
      profileUpdatedAt: profile?.updated_at ?? null,
      authCreatedAt: user?.created_at ?? null,
      lastSignInAt: user?.last_sign_in_at ?? null,
      providers: (user?.identities ?? []).map((i) => i.provider),
      // Gate/Google acceptance is server-stamped in app_metadata;
      // email-signup acceptance may only be in user_metadata. Export both.
      termsAcceptance: appMetadata.terms_acceptance ?? metadata.terms_acceptance ?? null,
      termsAcceptanceAppMetadata: appMetadata.terms_acceptance ?? null,
      termsAcceptanceUserMetadata: metadata.terms_acceptance ?? null,
      firstIntent: metadata.first_intent ?? null,
    },
    ...data,
    billing: {
      ...billingExportMetadata(billing as Record<string, unknown> | null),
      stripeCustomerId: (billing as Record<string, unknown> | null)?.stripe_customer_id ?? null,
      stripeSubscriptionId: (billing as Record<string, unknown> | null)?.stripe_subscription_id ?? null,
      lastPaidAt: (billing as Record<string, unknown> | null)?.last_paid_at ?? null,
    },
    googleCalendar: google,
    notes,
  }, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Disposition": 'attachment; filename="aevia-data-export.json"',
    },
  });
}
