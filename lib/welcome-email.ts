// Founder welcome email via Resend (server-only; RESEND_API_KEY never
// reaches the browser). Pure content/idempotency helpers are unit-tested in
// lib/welcome-email.test.mts; the send itself is fail-soft — it never
// throws, so a provider outage can never break signup or onboarding.

export const WELCOME_FROM = "Aziz from Aevia <aziz@aeviaplan.com>";
export const WELCOME_REPLY_TO = "hello@aeviaplan.com";
export const WELCOME_SUBJECT = "Welcome to Aevia — I'm Aziz";
export const WELCOME_PREVIEW = "I built this for my own week. Start with one real week.";
export const WELCOME_SENT_AT_KEY = "welcome_sent_at";

const RESEND_API_URL = "https://api.resend.com/emails";
const APP_URL = "https://aeviaplan.com/today";

/**
 * Stable per-user idempotency key. Two concurrent welcome requests for the
 * same user (double submit, retry after a lost response) collapse into one
 * Resend send instead of two emails. Resend keeps keys for 24 hours, which
 * is why the route also persists welcome_sent_at as the durable guard.
 */
export function welcomeIdempotencyKey(userId: string): string {
  return `aevia-welcome-${userId.trim()}`;
}

/** Durable once-only guard: a non-empty welcome_sent_at in user_metadata. */
export function hasWelcomeBeenSent(
  metadata: Record<string, unknown> | null | undefined,
): boolean {
  const value = metadata?.[WELCOME_SENT_AT_KEY];
  return typeof value === "string" && value.trim().length > 0;
}

/** Metadata to persist after a successful send, preserving existing keys. */
export function welcomeMetadataPatch(
  metadata: Record<string, unknown> | null | undefined,
  sentAt: string,
): Record<string, unknown> {
  return { ...(metadata ?? {}), [WELCOME_SENT_AT_KEY]: sentAt };
}

/**
 * First name for the greeting, or null for a neutral greeting. Only a real
 * display name is used — never guessed from the email local part, which
 * reads as "Hi aziz.abbasov123,". Control characters and markup are
 * stripped; the HTML body escapes whatever remains.
 */
export function welcomeFirstName(name: string | null | undefined): string | null {
  if (!name) return null;
  const cleaned = name.replace(/[\u0000-\u001f\u007f<>]/g, " ").trim();
  const first = cleaned.split(/\s+/)[0]?.slice(0, 40);
  return first ? first : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export type WelcomeEmail = {
  from: string;
  replyTo: string;
  subject: string;
  html: string;
  text: string;
};

/** Warm, concise, personal — a founder note, not a marketing blast. */
export function buildWelcomeEmail(name?: string | null): WelcomeEmail {
  const firstName = welcomeFirstName(name);
  const greeting = firstName ? `Hi ${firstName},` : "Hi,";
  const paragraphs = [
    "I'm Aziz. I built Aevia because I work full-time and study at the same time, and every planner I tried lied to me — they showed my classes and my shifts, but never told me the week didn't fit until I was already failing it.",
    "Aevia does the maths honestly. Add your shifts, classes and deadlines, and it places study where it can actually happen. When a shift moves or a day breaks, it replans instead of guilting you.",
    "Start with one real week. That's the whole onboarding: aeviaplan.com",
    "If something breaks or feels wrong, reply to this email. It comes to me, not a support queue.",
  ];
  const signOff = ["— Aziz", "Founder, Aevia Plan · Tallinn", "", "P.S. Students get their first month free, then €24/semester. We never auto-charge you — if you do nothing, you drop to Free, not into a bill."];
  const text = [greeting, "", ...paragraphs.flatMap((p) => [p, ""]), ...signOff, "", APP_URL].join("\n");
  // Both parts are generated from the same paragraphs/sign-off above, and
  // both carry the same link: the text part ends with APP_URL, so the HTML
  // part ends with the same URL as a real anchor (deliverability + parity
  // are guarded in lib/welcome-email.test.mts).
  const html = [
    `<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(WELCOME_PREVIEW)}</div>`,
    `<p>${escapeHtml(greeting)}</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p>${signOff.map(escapeHtml).join("<br>")}</p>`,
    `<p><a href="${APP_URL}">${APP_URL}</a></p>`,
  ].join("\n");
  return { from: WELCOME_FROM, replyTo: WELCOME_REPLY_TO, subject: WELCOME_SUBJECT, html, text };
}

export type WelcomeSendResult =
  | { ok: true; id: string | null }
  | { ok: false; reason: "not_configured" | "invalid_recipient" | "provider_error" | "network_error"; status: number | null };

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Send the welcome email through the Resend HTTP API. Fail-soft: every
 * failure is a returned result, never a throw, and the caller must not mark
 * welcome_sent_at unless this returns ok — so a later retry can still
 * deliver once the provider/env problem is fixed.
 */
export async function sendWelcomeEmail(options: {
  userId: string;
  to: string;
  name?: string | null;
  apiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<WelcomeSendResult> {
  const apiKey = options.apiKey ?? process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, reason: "not_configured", status: null };
  const to = options.to.trim();
  if (!options.userId.trim() || !EMAIL_SHAPE.test(to)) {
    return { ok: false, reason: "invalid_recipient", status: null };
  }
  const email = buildWelcomeEmail(options.name);
  const fetchFn = options.fetchFn ?? fetch;
  try {
    const res = await fetchFn(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": welcomeIdempotencyKey(options.userId),
      },
      body: JSON.stringify({
        from: email.from,
        to: [to],
        reply_to: email.replyTo,
        subject: email.subject,
        html: email.html,
        text: email.text,
        tags: [{ name: "category", value: "welcome" }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, reason: "provider_error", status: res.status };
    const body = (await res.json().catch(() => null)) as { id?: unknown } | null;
    return { ok: true, id: typeof body?.id === "string" ? body.id : null };
  } catch {
    return { ok: false, reason: "network_error", status: null };
  }
}
