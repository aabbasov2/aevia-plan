import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/public-routes";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));
  if (code) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      if (!error) {
        const response = NextResponse.redirect(new URL(next, request.url));
        response.cookies.set("aevia-auth-reveal", "1", { path: "/", maxAge: 30, sameSite: "lax" });
        return response;
      }
    } catch {
      // Fall through to the generic sign-in error below.
    }
  }
  const signIn = new URL("/signin", request.url);
  signIn.searchParams.set("error", "confirmation");
  return NextResponse.redirect(signIn);
}
