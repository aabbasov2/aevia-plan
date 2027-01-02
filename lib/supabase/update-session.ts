import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAppRoute, isPublicRoute, safeNextPath } from "@/lib/public-routes";
import {
  PRIVATE_ACCESS_COOKIE,
  gateDecision,
  hasPrivateAccess,
} from "@/lib/private-gate";
import { BOUNCE_PARAM } from "@/lib/launch-gate";
import { hasRecordedAcceptance } from "@/components/auth/terms-acceptance";
import { shouldGateToOnboarding } from "@/lib/onboarding-gate";

export async function updateSession(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const pathname = request.nextUrl.pathname;
  const isApiRoute = pathname.startsWith("/api/");
  const isPublic = isPublicRoute(pathname);

  if (!url || !key) {
    if (isPublic) return NextResponse.next({ request });
    if (isApiRoute) return NextResponse.json({ error: "Aevia is not configured yet." }, { status: 503 });
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/signin";
    loginUrl.search = "";
    loginUrl.searchParams.set("configuration", "missing");
    return NextResponse.redirect(loginUrl);
  }

  // Private-launch gate (Aziz, 2 Jan 2027): without the access cookie,
  // gated routes bounce page requests to the landing page (with the
  // one-shot notice flag) and refuse API requests with a plain 403; the
  // access link itself passes through to its route handler. Public
  // routes keep the normal session flow below.
  const gate = gateDecision(pathname);
  const gateAccess = hasPrivateAccess(request.cookies.get(PRIVATE_ACCESS_COOKIE)?.value);
  if (gate === "access") {
    return NextResponse.next({ request });
  }
  if (!gateAccess && gate === "gated") {
    if (isApiRoute) {
      return NextResponse.json({ error: "Aevia is in private launch." }, { status: 403 });
    }
    const bounceUrl = request.nextUrl.clone();
    bounceUrl.pathname = "/";
    bounceUrl.search = "";
    bounceUrl.searchParams.set(BOUNCE_PARAM, "1");
    return NextResponse.redirect(bounceUrl);
  }

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() { return request.cookies.getAll(); },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });

  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  const safeNext = safeNextPath(request.nextUrl.searchParams.get("next"));

  // A deleted user's JWT can remain cryptographically valid until expiry.
  // Never bounce the deletion landing back into the app; expire auth cookies.
  if (pathname === "/signin" && request.nextUrl.searchParams.get("accountDataDeleted") === "1") {
    request.cookies.getAll().filter(({ name }) => name.startsWith("sb-")).forEach(({ name }) => {
      response.cookies.set(name, "", { path: "/", maxAge: 0 });
    });
    return response;
  }

  const claimsMetadata = (claims as { user_metadata?: Record<string, unknown> } | undefined)?.user_metadata;
  const acceptTermsFlow = pathname === "/signup" &&
    request.nextUrl.searchParams.get("acceptTerms") === "1";

  if (claims && (pathname === "/" || pathname === "/signin" || pathname === "/signup" || pathname === "/forgot-password")) {
    // Private-launch gate: a signed-in user WITHOUT the access cookie
    // just sees the public page — bouncing them into the app would loop
    // against the gate above (the app routes would bounce them back).
    if (!gateAccess) return response;
    // Onboarding gate on every entry path (QA P1 #7): a signed-in user
    // who never finished onboarding resumes it from /, /signin and
    // /signup alike — not only /signup?next=/today. The terms flow is
    // exempt here; app-route terms gating below runs first there.
    if (!acceptTermsFlow && shouldGateToOnboarding(pathname, claimsMetadata, safeNext)) {
      const gate = request.nextUrl.clone();
      gate.pathname = "/onboarding";
      gate.search = "";
      return copyCookies(response, NextResponse.redirect(gate));
    }
    const home = request.nextUrl.clone();
    home.pathname = pathname === "/" ? "/today" : safeNext;
    home.search = "";
    // Preserve the terms flow query so the gate page can render.
    if (acceptTermsFlow) {
      home.pathname = "/signup";
      home.search = request.nextUrl.search;
    }
    return copyCookies(response, NextResponse.redirect(home));
  }

  // Live sessions are re-gated too: a signed-in user without a recorded
  // 18+/Terms acceptance (app_metadata in the JWT) cannot enter app routes
  // until they pass /signup?acceptTerms=1 (exempted in middleware.ts).
  if (claims && isAppRoute(pathname) &&
      !hasRecordedAcceptance((claims as { app_metadata?: Record<string, unknown> }).app_metadata)) {
    const gateUrl = request.nextUrl.clone();
    gateUrl.pathname = "/signup";
    gateUrl.search = "";
    gateUrl.searchParams.set("acceptTerms", "1");
    gateUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return copyCookies(response, NextResponse.redirect(gateUrl));
  }

  // Direct app routes gate on onboarding too (QA P1 #7): deep-linking
  // /today (or /calendar, /membership, …) no longer skips onboarding.
  // /onboarding itself is exempt inside shouldGateToOnboarding; terms
  // gating above already ran, so legal acceptance comes first.
  if (claims && isAppRoute(pathname) && shouldGateToOnboarding(pathname, claimsMetadata)) {
    const gate = request.nextUrl.clone();
    gate.pathname = "/onboarding";
    gate.search = "";
    return copyCookies(response, NextResponse.redirect(gate));
  }

  if (!claims && !isPublic && (isApiRoute || isAppRoute(pathname))) {
    if (isApiRoute) return copyCookies(response, NextResponse.json({ error: "Sign in to use Aevia." }, { status: 401 }));
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/signin";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", `${pathname}${request.nextUrl.search}`);
    return copyCookies(response, NextResponse.redirect(loginUrl));
  }

  return response;
}

function copyCookies(from: NextResponse, to: NextResponse) {
  from.cookies.getAll().forEach(({ name, value, ...options }) => to.cookies.set(name, value, options));
  return to;
}
