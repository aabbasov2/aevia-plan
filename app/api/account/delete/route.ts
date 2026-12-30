import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { createGoogleAdminClient, decryptGoogleToken, getGoogleConnection } from "@/lib/google-calendar-server";
import { DELETE_TABLES, hasRecentAuth, revokeGoogleToken } from "@/lib/account-delete";
import { cancelStripeSubscription, stripeTestConfig } from "@/lib/stripe-billing";

// Account deletion state machine. Order is deliberate:
//   1. billing lookup   — error = fail closed, nothing touched
//   2. tombstone upsert — pauses workspace sync from other devices
//   3. Stripe cancel    — any non-terminal subscription; on failure the
//                         tombstone is cleared and the response says so
//   4. Google revoke    — fail-soft (must not trap erasure), disclosed
//   5. table/profile/auth deletes — partial failure reports exactly what
//                         already happened; "nothing was deleted" is only
//                         ever said when it is true.
// Every error response carries { deleted:false, stage, subscriptionCanceled,
// googleRevoked, dataDeleted, retrySafe } so the UI can be honest.
const TERMINAL_SUBSCRIPTION_STATUSES = new Set(["canceled", "cancelled", "incomplete_expired"]);

export async function POST(request: Request) {
  const guard = await requireApiUser(request, "account-delete", 5);
  if (guard.response) return guard.response;
  const body = await request.json().catch(() => null);
  if (body?.confirmation !== "DELETE") {
    return NextResponse.json({ error: "Type DELETE to confirm." }, { status: 400 });
  }
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: "Account deletion is not configured yet. Contact privacy@aeviaplan.com." }, { status: 503 });
  }
  // Session must have authenticated within the last 10 minutes.
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    if (error || !hasRecentAuth(data?.claims as Record<string, unknown> | undefined)) {
      return NextResponse.json(
        { error: "Confirm it’s you in the delete dialog, then try again.", code: "reauth_required" },
        { status: 401 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Confirm it’s you in the delete dialog, then try again.", code: "reauth_required" },
      { status: 401 },
    );
  }
  const userId = guard.userId!;
  const admin = createGoogleAdminClient();
  const state = {
    stage: "billing_lookup",
    subscriptionCanceled: false,
    googleConnected: false,
    googleRevoked: false,
    tombstoneActive: false,
    dataDeleted: false,
    tablesCleared: [] as string[],
    tablesSkippedMissing: [] as string[],
  };
  const fail = (error: string, status = 503) => NextResponse.json(
    { error, deleted: false, retrySafe: true, ...state }, { status },
  );
  try {
    // 1. Billing lookup: fail closed on error. A missing row means no
    // recorded subscription (free account); an error means unknown —
    // never delete on unknown.
    const billingWithMode = await admin
      .from("billing_customers")
      .select("stripe_subscription_id,status,billing_mode")
      .eq("user_id", userId)
      .maybeSingle();
    const { data: billing, error: billingError } = billingWithMode.error
      ? await admin
          .from("billing_customers")
          .select("stripe_subscription_id,status")
          .eq("user_id", userId)
          .maybeSingle()
      : billingWithMode;
    if (billingError) {
      console.error("account-delete: billing lookup failed", billingError.message);
      return fail("We could not verify your billing status, so nothing was deleted. Try again in a moment or contact hello@aeviaplan.com.");
    }
    // Mode mismatch is direction-aware. Test row + live config: the id is
    // a test-mode object, not charging anyone, safe to skip cancellation.
    // Live row + test config: a REAL subscription may still be charging
    // and this key cannot cancel it — fail closed, delete nothing, and
    // route to a human. Skipping here would orphan recurring charges
    // while deleting the only record linking user to subscription.
    const billingMode = (billing as { billing_mode?: string | null } | null)?.billing_mode;
    const configuredMode = stripeTestConfig()?.mode;
    const hasLiveSubscription = Boolean(billing?.stripe_subscription_id)
      && !TERMINAL_SUBSCRIPTION_STATUSES.has((billing?.status ?? "").toLowerCase());
    if (billingMode === "live" && configuredMode === "test" && hasLiveSubscription) {
      return fail("Your paid subscription is recorded in live billing mode but this server is configured for test billing, so it cannot be canceled safely here. Nothing was deleted. Contact hello@aeviaplan.com so the subscription is canceled first.");
    }
    const skipCancelForTestRow = billingMode === "test" && configuredMode === "live";
    const needsCancel = !skipCancelForTestRow && hasLiveSubscription;
    if (needsCancel && !stripeTestConfig()) {
      return fail("Your paid subscription must be canceled before deletion, but billing is unavailable. Contact hello@aeviaplan.com — nothing was deleted.");
    }

    // 2. Tombstone first (upsert: accounts that never synced have no
    // user_preferences row, and an UPDATE would silently no-op).
    state.stage = "tombstone";
    const { error: tombstoneError } = await admin
      .from("user_preferences")
      .upsert({ user_id: userId, deleting_at: new Date().toISOString() }, { onConflict: "user_id" });
    if (tombstoneError) {
      console.error("account-delete: tombstone failed", tombstoneError.message);
      if (/deleting_at|schema cache|does not exist/i.test(tombstoneError.message)) {
        // Column not migrated: sync on other devices cannot be paused,
        // so deleting now risks a second device resurrecting data into
        // a half-deleted account. Fail closed — the migration must be
        // applied before deletion is enabled; contact route meanwhile.
        return fail("Deletion is temporarily unavailable because a required database update has not been applied yet, so nothing was deleted. Contact privacy@aeviaplan.com and we will delete your account manually.");
      }
      return fail("Deletion could not start safely, so nothing was deleted. Try again in a moment.");
    } else {
      state.tombstoneActive = true;
    }
    const clearTombstone = async () => {
      if (!state.tombstoneActive) return true;
      const { error } = await admin.from("user_preferences")
        .update({ deleting_at: null }).eq("user_id", userId);
      if (!error) state.tombstoneActive = false;
      return !error;
    };

    // 3. Stripe cancel: any non-terminal status (active, trialing,
    // past_due, incomplete, unpaid, paused, unknown) — a surviving
    // subscription must never keep charging a deleted account.
    state.stage = "stripe_cancel";
    if (needsCancel) {
      try {
        await cancelStripeSubscription(stripeTestConfig()!, billing!.stripe_subscription_id);
        state.subscriptionCanceled = true;
      } catch (error) {
        console.error("account-delete: stripe cancel failed", error instanceof Error ? error.message : error);
        const cleared = await clearTombstone();
        return fail(cleared
          ? "Your paid subscription could not be canceled, so nothing was deleted and your account is unchanged. Try again or contact hello@aeviaplan.com."
          : "Your paid subscription could not be canceled and your account sync is paused. Nothing was deleted. Retry deletion, or contact hello@aeviaplan.com to restore sync.");
      }
    }

    // 4. Google revoke: invalid_token counts as revoked; any other
    // failure must not trap erasure — delete Aevia data anyway and
    // disclose that Google-side access may remain.
    state.stage = "google_revoke";
    const conn = await getGoogleConnection(userId);
    state.googleConnected = Boolean(conn);
    if (conn) {
      try {
        const revoked = await revokeGoogleToken(decryptGoogleToken(conn.refresh_token_ciphertext, userId));
        state.googleRevoked = revoked.ok;
      } catch {
        state.googleRevoked = false;
      }
      if (!state.googleRevoked) console.error("account-delete: google revoke failed, deleting anyway");
    }

    // 5. Deletes. From here a failure is partial: the response states
    // what already happened (subscription/Google/tables) instead of
    // claiming nothing was deleted. Retry is idempotent.
    state.stage = "table_delete";
    // billing_customers is NOT swept here: its user_id FK references
    // auth.users ON DELETE CASCADE, so the row cannot outlive the auth
    // identity anyway, and keeping it until auth deletion preserves the
    // billing linkage for an idempotent retry. Payment/tax retention is
    // Stripe-side (see Privacy Policy); an Aevia-side retained tax
    // ledger would need a new table without that FK (schema lane).
    // student_code_sends (send ledger) IS deleted; the free-month claim
    // tombstone deliberately survives, disclosed in the Privacy Policy.
    const tablesToDelete = [
      ...DELETE_TABLES.filter((table) => table !== "billing_customers"),
      "student_code_sends",
    ];
    for (const table of tablesToDelete) {
      const { error, count } = await admin.from(table)
        .delete({ count: "exact" }).eq("user_id", userId);
      if (error) {
        if (/does not exist|schema cache/i.test(error.message)) {
          console.error(`account-delete: optional table missing: ${table}`);
          state.tablesSkippedMissing.push(table);
          continue;
        }
        throw error;
      }
      state.tablesCleared.push(table);
      if ((count ?? 0) > 0) state.dataDeleted = true;
    }
    state.stage = "profile_delete";
    const { error: profileError } = await admin.from("profiles").delete().eq("id", userId);
    if (profileError) throw profileError;
    state.stage = "auth_delete";
    const { error: authError } = await admin.auth.admin.deleteUser(userId);
    // Idempotent retry: already-deleted auth user is success.
    if (authError && !/not found/i.test(authError.message)) throw authError;
    return NextResponse.json({
      deleted: true,
      deletedAt: new Date().toISOString(),
      tablesCleared: state.tablesCleared,
      tablesSkippedMissing: state.tablesSkippedMissing,
      googleConnected: state.googleConnected,
      googleRevoked: state.googleRevoked,
      subscriptionCanceled: state.subscriptionCanceled,
      tombstoneActive: state.tombstoneActive,
    });
  } catch (error) {
    console.error("account-delete: failed at stage", state.stage,
      error instanceof Error ? error.message : error);
    const already = [
      state.subscriptionCanceled ? "your subscription was already canceled" : null,
      state.googleRevoked ? "Google Calendar access was already revoked" : null,
      state.dataDeleted ? "some of your data was already deleted" : null,
    ].filter(Boolean).join(", ");
    return fail(
      `Deletion could not finish${already ? ` (${already})` : ""}. ` +
      "Retry deletion to complete it, or contact privacy@aeviaplan.com.",
    );
  }
}
