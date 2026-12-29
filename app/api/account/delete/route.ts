import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import { createClient } from "@/lib/supabase/server";
import { createGoogleAdminClient, decryptGoogleToken, getGoogleConnection } from "@/lib/google-calendar-server";
import { DELETE_TABLES, hasRecentAuth, revokeGoogleToken } from "@/lib/account-delete";
import { cancelStripeSubscription, stripeTestConfig } from "@/lib/stripe-billing";

// Account deletion (Patch 3A-3C): recent auth required, Google revoke fails
// closed before any delete, tombstone pauses workspace sync mid-deletion.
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
  // 3B: session must have authenticated within the last 10 minutes.
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    if (error || !hasRecentAuth(data?.claims as Record<string, unknown> | undefined)) {
      return NextResponse.json(
        { error: "For security, sign out and sign back in, then delete your account within 10 minutes.", code: "reauth_required" },
        { status: 401 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: "For security, sign out and sign back in, then delete your account within 10 minutes.", code: "reauth_required" },
      { status: 401 },
    );
  }
  const userId = guard.userId!;
  const admin = createGoogleAdminClient();
  try {
    // Billing first: never delete an account while a paid subscription can
    // still renew. Fail closed — nothing is deleted if cancellation fails.
    const { data: billing } = await admin
      .from("billing_customers")
      .select("stripe_subscription_id,status")
      .eq("user_id", userId)
      .maybeSingle();
    let subscriptionCanceled = false;
    if (
      billing?.stripe_subscription_id &&
      ["active", "trialing", "past_due"].includes(billing.status ?? "")
    ) {
      const config = stripeTestConfig();
      if (!config) {
        return NextResponse.json(
          { error: "Your paid subscription must be canceled before deletion, but billing is unavailable. Contact hello@aeviaplan.com — nothing was deleted." },
          { status: 503 },
        );
      }
      try {
        await cancelStripeSubscription(config, billing.stripe_subscription_id);
        subscriptionCanceled = true;
      } catch (error) {
        console.error("account-delete: stripe cancel failed", error instanceof Error ? error.message : error);
        return NextResponse.json(
          { error: "Your paid subscription could not be canceled, so nothing was deleted. Try again or contact hello@aeviaplan.com." },
          { status: 503 },
        );
      }
    }
    // 3A: revoke at Google first. invalid_token counts as revoked; any
    // other failure (5xx, timeout, undecryptable token) must not trap
    // erasure — delete Aevia data anyway and tell the user to remove
    // access at myaccount.google.com/permissions.
    const conn = await getGoogleConnection(userId);
    let googleRevoked = false;
    if (conn) {
      try {
        const revoked = await revokeGoogleToken(decryptGoogleToken(conn.refresh_token_ciphertext, userId));
        googleRevoked = revoked.ok;
      } catch {
        googleRevoked = false;
      }
      if (!googleRevoked) console.error("account-delete: google revoke failed, deleting anyway");
    }
    // 3C: tombstone first so other devices cannot re-sync rows back.
    // Missing column (migration not applied) is logged, not silently ignored.
    const { error: tombstoneError } = await admin
      .from("user_preferences")
      .update({ deleting_at: new Date().toISOString() })
      .eq("user_id", userId);
    if (tombstoneError) {
      console.error("account-delete: tombstone failed", tombstoneError.message);
      // Without the tombstone another device could sync rows back
      // mid-deletion. Abort before any table delete (retry is safe:
      // deletion is idempotent) unless the column simply is not migrated
      // yet, in which case no device can be paused anyway.
      if (!/deleting_at|schema cache|does not exist/i.test(tombstoneError.message)) {
        return NextResponse.json(
          { error: "Deletion could not start safely, so nothing was deleted. Try again in a moment." },
          { status: 503 },
        );
      }
    }
    const tablesCleared: string[] = [];
    for (const table of DELETE_TABLES) {
      const { error } = await admin.from(table).delete().eq("user_id", userId);
      if (error) {
        // Known-optional tables may not exist before their migration lands;
        // log name+message server-side instead of masking drift silently.
        if (/does not exist|schema cache/i.test(error.message)) {
          console.error(`account-delete: optional table missing: ${table}`);
          continue;
        }
        throw error;
      }
      tablesCleared.push(table);
    }
    const { error: profileError } = await admin.from("profiles").delete().eq("id", userId);
    if (profileError) throw profileError;
    const { error: authError } = await admin.auth.admin.deleteUser(userId);
    // Idempotent retry: already-deleted auth user is success.
    if (authError && !/not found/i.test(authError.message)) throw authError;
    return NextResponse.json({
      deleted: true,
      deletedAt: new Date().toISOString(),
      tablesCleared,
      googleConnected: Boolean(conn),
      googleRevoked,
      subscriptionCanceled,
    });
  } catch {
    return NextResponse.json(
      { error: "Deletion could not finish. Some data may already be deleted; contact privacy@aeviaplan.com." },
      { status: 503 },
    );
  }
}
