// Admin gate hardening (inventory item 18 / §11).
//
// Before: email-allowlist only, denial page confirmed the mechanism.
// Now, fail-closed, in order:
//  1. ADMIN_USER_IDS (comma-separated Supabase user UUIDs): if set, ONLY
//     those UUIDs pass — email alone is never enough (an email can be
//     re-registered; a UUID cannot).
//  2. Else ADMIN_EMAILS fallback, and only with a confirmed email
//     (email_confirmed_at present).
//  3. ADMIN_REQUIRE_AAL2 additionally requires an MFA (aal2) session.
//     Only explicit "1"/"true" (or an explicit "0"/"false"/unset for
//     off) are honoured: any OTHER non-empty value is treated as
//     REQUIRE (fail closed) — a typo like "yes" must never silently
//     disable the MFA requirement (wave-2 QA). The aal claim is only
//     trusted when the JWT's sub is bound to the resolved user id
//     (aalFromClaims). Preparation only: MFA enrolment itself is a
//     Supabase dashboard action for Aziz; flipping the env before
//     enrolling locks admins out (fail-closed by design).
// Denied requests get a plain 404 (notFound) so the gate's existence and
// mechanism are not confirmed to non-admins. Every decision is audit
// logged (structured console line + optional ADMIN_AUDIT_WEBHOOK_URL).

export type AdminIdentity = {
  id: string | null;
  email: string | null;
  emailConfirmedAt: string | null;
  aal: string | null;
  /** JWT `sub` the aal claim was read from, when the caller resolved
   * claims separately (lib/admin-gate-server.ts). When present it must
   * equal `id` for the aal claim to be trusted. */
  claimsSub?: string | null;
};

/**
 * Extract the aal claim from a verified JWT claims object, bound to the
 * user it belongs to: returns null unless claims.sub is exactly the
 * resolved user's id. Trusting `aal` from a claims payload whose sub
 * was never checked would let a mismatched/stale claims object lend
 * its MFA level to a different identity.
 */
export function aalFromClaims(claims: unknown, userId: string | null): string | null {
  if (!claims || typeof claims !== "object" || !userId) return null;
  const { sub, aal } = claims as { sub?: unknown; aal?: unknown };
  if (typeof sub !== "string" || sub !== userId) return null;
  return typeof aal === "string" ? aal : null;
}

/** ADMIN_REQUIRE_AAL2 parsing: explicit on/off only; garbage = ON. */
export function parseRequireAal2(raw: string | undefined): boolean {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "" || value === "0" || value === "false") return false;
  // "1"/"true" are the explicit on values; anything else non-empty
  // ("yes", "2", "on", a typo) fails CLOSED as require-aal2 rather
  // than silently disabling the MFA requirement.
  return true;
}

export type AdminGateConfig = {
  userIds: string[];
  /** ADMIN_USER_IDS was set (non-empty), even if every entry malformed. */
  userIdsConfigured: boolean;
  emails: string[];
  requireAal2: boolean;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function adminGateConfig(
  env: Record<string, string | undefined> = process.env,
): AdminGateConfig {
  const split = (value: string | undefined) =>
    (value ?? "").split(",").map((entry) => entry.trim()).filter(Boolean);
  const rawUserIds = split(env.ADMIN_USER_IDS);
  return {
    // Malformed entries are dropped, never treated as wildcards — but
    // their presence still counts as "configured" (see isAdminIdentity).
    userIds: rawUserIds.filter((entry) => UUID_RE.test(entry)),
    userIdsConfigured: rawUserIds.length > 0,
    emails: split(env.ADMIN_EMAILS).map((entry) => entry.toLowerCase()),
    requireAal2: parseRequireAal2(env.ADMIN_REQUIRE_AAL2),
  };
}

export function isAdminIdentity(
  identity: AdminIdentity,
  config: AdminGateConfig,
): boolean {
  if (!identity.id) return false;
  if (config.requireAal2) {
    if (identity.aal !== "aal2") return false;
    // The aal claim must belong to THIS user: a claims sub that does
    // not match the resolved user id voids the MFA proof.
    if (identity.claimsSub != null && identity.claimsSub !== identity.id) return false;
  }
  // Fail closed on malformed ADMIN_USER_IDS (QA P2): if the variable is
  // set at all, ONLY valid listed UUIDs pass. Previously a typo'd value
  // filtered to empty and silently fell back to the email allowlist,
  // contradicting "if set, ONLY those UUIDs".
  if (config.userIdsConfigured) {
    return config.userIds.some(
      (id) => id.toLowerCase() === identity.id!.toLowerCase(),
    );
  }
  if (!identity.email || !identity.emailConfirmedAt) return false;
  return config.emails.includes(identity.email.toLowerCase());
}

/** Audit hook: structured log line, optional webhook. No email/PII. */
export function auditAdminAccess(input: {
  surface: string;
  outcome: "granted" | "denied";
  userId: string | null;
}): void {
  const record = {
    event: "admin_access",
    surface: input.surface,
    outcome: input.outcome,
    userId: input.userId,
    at: new Date().toISOString(),
  };
  console.info(JSON.stringify(record));
  const webhook = process.env.ADMIN_AUDIT_WEBHOOK_URL;
  if (webhook) {
    // Bounded wait (wave-3): a hung webhook endpoint must not leave a
    // dangling request per admin decision; the audit line above is the
    // durable record, the webhook is best-effort.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ADMIN_AUDIT_WEBHOOK_TIMEOUT_MS);
    void fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(record),
      signal: controller.signal,
    }).catch(() => undefined).finally(() => clearTimeout(timer));
  }
}

export const ADMIN_AUDIT_WEBHOOK_TIMEOUT_MS = 3000;
