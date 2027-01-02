import { NextResponse } from "next/server";
import {
  PRIVATE_ACCESS_COOKIE,
  PRIVATE_ACCESS_COOKIE_MAX_AGE,
  PRIVATE_ACCESS_TOKEN,
  accessTokenMatches,
} from "@/lib/private-gate";

// The private-access link (Aziz + Otto only). A correct token mints the
// long-lived access cookie and lands on /signin; anything else is a plain
// 404 that confirms nothing about the mechanism. The token itself is a
// server-only constant (lib/private-gate.ts) and appears in no sitemap,
// robots file, page HTML or client bundle. Responses are noindex and
// never cached.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const { token } = await params;
  if (!accessTokenMatches(token)) {
    return new NextResponse("Not found", {
      status: 404,
      headers: { "X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store" },
    });
  }
  const response = NextResponse.redirect(new URL("/signin", request.url), 307);
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  response.headers.set("Cache-Control", "no-store");
  response.cookies.set(PRIVATE_ACCESS_COOKIE, PRIVATE_ACCESS_TOKEN, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: PRIVATE_ACCESS_COOKIE_MAX_AGE,
  });
  return response;
}
