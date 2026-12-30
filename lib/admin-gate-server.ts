import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import {
  aalFromClaims,
  adminGateConfig,
  auditAdminAccess,
  isAdminIdentity,
  type AdminIdentity,
} from "@/lib/admin-gate";

/** Resolve the signed-in identity (user + JWT aal) for the admin gate. */
export async function currentAdminIdentity(): Promise<AdminIdentity> {
  const empty: AdminIdentity = {
    id: null, email: null, emailConfirmedAt: null, aal: null,
  };
  try {
    const supabase = await createClient();
    const [{ data: userData }, { data: claimsData }] = await Promise.all([
      supabase.auth.getUser(),
      supabase.auth.getClaims(),
    ]);
    const user = userData.user;
    if (!user) return empty;
    const rawClaims = claimsData?.claims as { aal?: string; sub?: string } | undefined;
    return {
      id: user.id,
      email: user.email ?? null,
      emailConfirmedAt: user.email_confirmed_at ?? null,
      // Bind the JWT claims to this user: an aal from a token whose
      // sub is a different user must not confer MFA proof here.
      aal: aalFromClaims(rawClaims, user.id),
      claimsSub: rawClaims?.sub ?? null,
    };
  } catch {
    return empty;
  }
}

/**
 * Fail-closed gate for admin surfaces (/admin/analytics, /pitch).
 * Non-admins get a plain 404; every decision is audit-logged.
 */
export async function requireAdmin(surface: string): Promise<AdminIdentity> {
  const identity = await currentAdminIdentity();
  const granted = isAdminIdentity(identity, adminGateConfig());
  auditAdminAccess({
    surface,
    outcome: granted ? "granted" : "denied",
    userId: identity.id,
  });
  if (!granted) notFound();
  return identity;
}
