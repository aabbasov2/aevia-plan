import type { NextConfig } from "next";

// CSP (inventory item 18): was report-only and would have broken
// Turnstile if enforced as-is (no challenges.cloudflare.com). Origins
// re-derived from the codebase: self, Supabase (REST+realtime), and
// Cloudflare Turnstile (script + frame + connect) are the only external
// browser origins; fonts/images are self-hosted (img https: kept for
// OAuth profile avatars). Now ENFORCED. Residual: 'unsafe-inline' for
// script/style remains because Next's inline bootstrap + JSON-LD have
// no nonce plumbing yet (middleware nonce is the follow-up); external
// script injection, framing, form hijack and object embeds are blocked
// regardless.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "manifest-src 'self'",
  "worker-src 'self' blob:",
].join("; ");

const nextConfig: NextConfig = {
  reactStrictMode: true,
  outputFileTracingRoot: __dirname,
  turbopack: {
    root: __dirname,
  },
  async redirects() {
    return [
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.aeviaplan.com" }],
        destination: "https://aeviaplan.com/:path*",
        permanent: true,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
          { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
          { key: "Content-Security-Policy", value: CSP },
        ],
      },
      // Sensitive surfaces must never be stored by shared caches.
      ...["/admin/:path*", "/pitch", "/api/account/:path*", "/api/analytics/:path*"].map(
        (source) => ({
          source,
          headers: [{ key: "Cache-Control", value: "no-store" }],
        }),
      ),
    ];
  },
};

export default nextConfig;
