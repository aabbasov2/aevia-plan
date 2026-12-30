// List-Unsubscribe support for FUTURE marketing mail (RFC 2369 headers,
// RFC 8058 one-click POST). This is infrastructure only: nothing sends
// marketing mail yet, and the helper is deliberately hard to trigger by
// accident —
//
//   * kind must be exactly "marketing" (transactional mail — welcome,
//     auth/confirmation, verification codes — NEVER gets these headers;
//     unsubscribing from a welcome email is meaningless and the header
//     would only confuse filters and users), and
//   * enabled must be explicitly true (default OFF), and
//   * a valid https unsubscribe URL must be supplied.
//
// Any missing/invalid input returns no headers at all — fail closed.

export type EmailKind = "transactional" | "marketing";

export type ListUnsubscribeOptions = {
  kind: EmailKind;
  /** Master switch for marketing sends. Default: off. */
  enabled?: boolean;
  /** Per-recipient one-click unsubscribe URL (https only). */
  unsubscribeUrl?: string | null;
  /** Optional mailto fallback target, e.g. "unsubscribe@aeviaplan.com". */
  unsubscribeEmail?: string | null;
};

const EMAIL_SHAPE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function validUnsubscribeUrl(value: string | null | undefined): string | null {
  const url = value?.trim();
  if (!url || /[\s<>]/.test(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * Headers for a Resend-style `headers` payload field, or {} when the send
 * must not carry them (transactional kind, disabled, or no valid URL).
 */
export function buildListUnsubscribeHeaders(
  options: ListUnsubscribeOptions,
): Record<string, string> {
  if (options.kind !== "marketing") return {};
  if (options.enabled !== true) return {};
  const url = validUnsubscribeUrl(options.unsubscribeUrl);
  if (!url) return {};
  const targets = [`<${url}>`];
  const email = options.unsubscribeEmail?.trim();
  if (email && EMAIL_SHAPE.test(email)) targets.push(`<mailto:${email}>`);
  return {
    "List-Unsubscribe": targets.join(", "),
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/**
 * Merge List-Unsubscribe headers into a send payload that has an optional
 * `headers` field. No-op (returns the payload unchanged) whenever the
 * helper produces no headers, so wiring this into a future marketing send
 * can never leak the headers onto a transactional one.
 */
export function withListUnsubscribeHeaders<T extends { headers?: Record<string, string> }>(
  payload: T,
  options: ListUnsubscribeOptions,
): T {
  const headers = buildListUnsubscribeHeaders(options);
  if (Object.keys(headers).length === 0) return payload;
  return { ...payload, headers: { ...(payload.headers ?? {}), ...headers } };
}
