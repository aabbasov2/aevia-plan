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
  "/pricing",
  "/capacity-checker",
  "/trial",
  "/compare",
  "/et",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
  "/opengraph-image",
]);

export function isPublicRoute(pathname: string) {
  return PUBLIC_ROUTES.has(pathname) || pathname.startsWith("/compare/") || pathname === "/auth/callback" || pathname === "/auth/confirm" || pathname === "/api/ai/estimate-task";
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

export const APP_ROUTES = ["/today","/tasks","/calendar","/thoughts","/aevia","/projects","/commitments","/inbox","/focus-world","/settings","/onboarding","/pitch"];
export function isAppRoute(pathname: string) { return APP_ROUTES.some(r => pathname === r || pathname.startsWith(r + "/")); }
