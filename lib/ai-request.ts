// Request-side guards for cost-bearing AI routes (inventory 9):
// trusted client IP, body-size cap before JSON parse, and the optional
// Turnstile hook for the anonymous estimate endpoint.

type HeaderReader = { get(name: string): string | null };

/**
 * Client IP from platform-set headers first. The first X-Forwarded-For
 * entry is client-spoofable wherever the platform does not overwrite
 * it, so it is only the last resort (Vercel sets x-real-ip /
 * x-vercel-forwarded-for itself). The anon spend sub-ceiling in
 * lib/ai-spend.ts is the real backstop when IPs rotate anyway.
 */
export function trustedClientIp(headers: HeaderReader): string {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 64);
  const vercelForwarded = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
  if (vercelForwarded) return vercelForwarded.slice(0, 64);
  const forwarded = headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  // Rightmost entry was appended by the nearest proxy; leftmost is the
  // value a client can forge.
  return (forwarded?.[forwarded.length - 1] || "unknown").slice(0, 64);
}

/** Declared body size over the cap: reject before paying JSON parse CPU. */
export function bodyTooLarge(headers: HeaderReader, maxBytes: number): boolean {
  const declared = Number(headers.get("content-length"));
  return Number.isFinite(declared) && declared > maxBytes;
}

export function turnstileConfigured(): boolean {
  return Boolean(process.env.TURNSTILE_SECRET_KEY);
}

/**
 * Verify a Turnstile token server-side. Only called when
 * TURNSTILE_SECRET_KEY is configured; then a missing/invalid token or
 * an unreachable verifier fails closed for AI spend (the estimate
 * route returns its deterministic fallback — signup never blocks,
 * but anonymous AI is never given away unverified). Tokens are
 * single-use: the estimate widget needs its own token, never the
 * signup form's Supabase captcha token.
 */
export async function verifyTurnstileToken(
  token: unknown,
  ip: string,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true;
  if (typeof token !== "string" || !token || token.length > 2048) return false;
  try {
    const response = await fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token, ...(ip !== "unknown" ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return false;
    const data = (await response.json()) as { success?: unknown };
    return data.success === true;
  } catch {
    return false;
  }
}
