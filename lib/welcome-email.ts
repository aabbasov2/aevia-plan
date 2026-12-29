// Founder welcome email via Resend (server-only; RESEND_API_KEY never
// reaches the browser). Pure content/idempotency helpers are unit-tested in
// lib/welcome-email.test.mts; the send itself is fail-soft — it never
// throws, so a provider outage can never break signup or onboarding.

export const WELCOME_FROM = "Aziz at Aevia <aziz@aeviaplan.com>";
export const WELCOME_REPLY_TO = "hello@aeviaplan.com";
export const WELCOME_SUBJECT = "Welcome to Aevia — a quick hello";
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
  const greeting = firstName ? `Hi ${firstName},` : "Hi there,";
  const paragraphs = [
    "I'm Aziz, the founder of Aevia. Thanks for joining — genuinely.",
    "I built Aevia for people juggling work and study, because a plan that ignores your shifts, classes and actual energy isn't a plan, it's a guilt list. Aevia works around your real capacity and replans when the day changes, so you can see what honestly fits.",
    "One small suggestion: put in your next shift or class and one thing you want to get done, and let Aevia shape today around them. A realistic day beats a perfect one you abandon by noon.",
    "And if anything feels off, confusing or missing, just reply to this email. It reaches me, I read every reply, and early feedback is exactly how this gets better.",
  ];
  const signOff = ["— Aziz", "Aziz Abbasov, Founder & CEO, Aevia"];
  const text = [greeting, "", ...paragraphs.flatMap((p) => [p, ""]), ...signOff, "", APP_URL].join("\n");
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    `<p><a href="${APP_URL}">Open Aevia</a></p>`,
    `<p>${signOff.map(escapeHtml).join("<br>")}</p>`,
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
