export const PUBLIC_ROUTES = new Set([
  "/",
  "/signin",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/privacy",
  "/terms",
  "/accessibility",
  "/for-working-students",
  "/best-ai-planner-for-working-students",
  "/guides",
  "/blog",
  "/pricing",
  "/faq",
  "/capacity-checker",
  "/trial",
  "/compare",
  "/et",
  "/robots.txt",
  "/llms.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/opengraph-image",
  // IndexNow ownership key file (lib/brand-structured-data.ts INDEXNOW_KEY_PATH)
  "/eb762f464b6a4b3d80761289f0e46838.txt",
]);

export function isPublicRoute(pathname: string) {
  return PUBLIC_ROUTES.has(pathname) || pathname.startsWith("/compare/") || pathname.startsWith("/guides/") || pathname.startsWith("/blog/") || pathname === "/auth/callback" || pathname === "/auth/confirm" || pathname === "/api/ai/estimate-task" || pathname === "/api/billing/webhook" || pathname === "/api/analytics/event" || pathname === "/api/waitlist"; // webhook Stripe-signed; analytics consent+allowlist verified in route; waitlist same-origin + rate-limited + validated in route (private-launch gate, 2 Jan 2027)
}

export function safeNextPath(value: string | null | undefined, fallback = "/today") {
  if (!value?.startsWith("/") || /[\\\u0000-\u001f\u007f]/.test(value) || /%(?:09|0a|0d|5c)/i.test(value)) return fallback;
  try {
    const base = "https://aevia.invalid";
    const url = new URL(value, base);
    if (url.origin !== base || url.pathname.startsWith("//")) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

// Item 24: /plan and /membership were reachable unauthenticated (200,
// indexable). They are app routes: middleware redirects signed-out
// visitors to /signin. /admin likewise (page also fail-closed checks
// the admin allowlist server-side).
export const APP_ROUTES = ["/today","/plan","/tasks","/calendar","/thoughts","/aevia","/projects","/commitments","/inbox","/focus-world","/membership","/settings","/onboarding","/pitch","/admin"];
export function isAppRoute(pathname: string) { return APP_ROUTES.some(r => pathname === r || pathname.startsWith(r + "/")); }

// Routes rendered by AuthShell (sign-in, sign-up, password recovery). The
// analytics consent banner renders in-flow on these instead of fixed, so
// it can never cover the form's exit links (anti-slop fix 2, 2026-12-31).
export const AUTH_ROUTES = ["/signin", "/signup", "/forgot-password", "/reset-password"];
export function isAuthRoute(pathname: string) { return AUTH_ROUTES.includes(pathname); }
