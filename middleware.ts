import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/update-session";
import { PRIVATE_ACCESS_COOKIE, hasPrivateAccess } from "@/lib/private-gate";

export async function middleware(request: NextRequest) {
  // 18+/Terms gate: signed-in users without a recorded acceptance are
  // sent to /signup?acceptTerms=1. updateSession redirects any signed-in
  // /signup request into the app, which would bypass the gate by
  // construction — exempt the gate URL so it actually renders. The gate
  // page itself re-checks the session and acceptance client-side and
  // passes recorded users through; session refresh is skipped only for
  // this one page load.
  // Private-launch gate (2 Jan 2027): the exemption now additionally
  // requires the access cookie — without it, updateSession bounces
  // /signup to the landing page like every other gated route.
  if (
    request.nextUrl.pathname === "/signup" &&
    request.nextUrl.searchParams.get("acceptTerms") === "1" &&
    hasPrivateAccess(request.cookies.get(PRIVATE_ACCESS_COOKIE)?.value)
  ) {
    return NextResponse.next({ request });
  }
  return updateSession(request);
}

export const config = {
  matcher: [
    // API routes always run middleware, even if the path ends in an image extension.
    "/api/:path*",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
