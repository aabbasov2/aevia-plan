export const PUBLIC_ROUTES = new Set([
  "/",
  "/signin",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/privacy",
  "/terms",
  "/robots.txt",
  "/sitemap.xml",
  "/manifest.webmanifest",
]);

export function isPublicRoute(pathname: string) {
  return PUBLIC_ROUTES.has(pathname) || pathname.startsWith("/auth/");
}

export function safeNextPath(value: string | null | undefined, fallback = "/today") {
  return value?.startsWith("/") && !value.startsWith("//") ? value : fallback;
}
