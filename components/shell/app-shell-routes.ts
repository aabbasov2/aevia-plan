// Route matrix for AppShell (soft-404 fix, 2026-12-30):
// - "bare": known public/auth/legal routes render children as-is.
// - "app": known MVP app routes render children inside the sidebar shell.
//   (Middleware still redirects signed-out users away from app routes;
//   the shell itself never exposes app data.)
// - "not-found": anything else is an unknown route. Children here is
//   Next's not-found page (app/not-found.tsx) with a real 404 status —
//   render it bare instead of masking it with "Coming soon", which made
//   unknown URLs look like planned pages and bounced anonymous visitors
//   to sign-in via a "Back to Today" link.
export const MVP_APP_ROUTES = [
  "/today", "/plan", "/tasks", "/calendar", "/aevia", "/thoughts",
  "/projects", "/commitments", "/inbox", "/focus-world", "/membership",
] as const;

export type ShellMode = "bare" | "app" | "not-found";

export function shellMode(pathname: string, isPublicRoute: (p: string) => boolean): ShellMode {
  if (
    isPublicRoute(pathname) ||
    pathname === "/pitch" ||
    pathname === "/settings/password" ||
    pathname === "/onboarding" ||
    // Founder dashboard: the page itself fail-closed checks ADMIN_EMAILS
    // server-side; the shell must not mask it with ComingSoon.
    pathname === "/admin/analytics"
  ) return "bare";
  if ((MVP_APP_ROUTES as readonly string[]).includes(pathname)) return "app";
  return "not-found";
}
