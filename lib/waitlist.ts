// Public waitlist capture for the private-launch gate (Aziz, 2 Jan 2027).
// Pure logic lives here so the route stays a thin wrapper and the join
// behaviour (validation, duplicate handling) is unit-testable with a fake
// client. Rows are written only via the service role from
// app/api/waitlist/route.ts; the table itself has RLS on and no client
// policies (see supabase/migrations/202701020001_waitlist.sql).

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Trim + lowercase + validate. Returns null for anything that is not a
 * plausible email address (mirrors the auth form's validator). */
export function normalizeWaitlistEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > 320) return null;
  return EMAIL_RE.test(email) ? email : null;
}

export const WAITLIST_SOURCES = ["landing", "pricing", "signup"] as const;

/** Source is a small allowlist; anything else is recorded as "landing"
 * rather than rejected — the address is what matters. */
export function waitlistSource(raw: unknown): (typeof WAITLIST_SOURCES)[number] {
  return (WAITLIST_SOURCES as readonly string[]).includes(raw as string)
    ? (raw as (typeof WAITLIST_SOURCES)[number])
    : "landing";
}

/** Minimal shape of the service-role client the join needs. */
export type WaitlistAdmin = {
  from(table: string): {
    insert(row: Record<string, string>): PromiseLike<{ error: { code?: string; message?: string } | null }>;
  };
};

export type WaitlistJoinResult =
  | { status: "joined" }
  | { status: "duplicate" }
  | { status: "unavailable" };

/**
 * Insert one waitlist row. A unique violation (Postgres 23505) is the
 * friendly duplicate state, never an error; any other failure is
 * "unavailable" so the route can answer honestly instead of pretending
 * the address was recorded.
 */
export async function joinWaitlist(
  admin: WaitlistAdmin,
  email: string,
  source: string,
): Promise<WaitlistJoinResult> {
  try {
    const { error } = await admin.from("waitlist").insert({ email, source });
    if (!error) return { status: "joined" };
    if (error.code === "23505") return { status: "duplicate" };
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}
