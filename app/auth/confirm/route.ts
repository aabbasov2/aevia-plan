import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/public-routes";

const ALLOWED_TYPES = new Set<EmailOtpType>(["signup", "recovery", "invite", "email_change"]);

export async function GET(request: NextRequest) {
  const tokenHash = request.nextUrl.searchParams.get("token_hash");
  const type = request.nextUrl.searchParams.get("type") as EmailOtpType | null;
  const next = safeNextPath(request.nextUrl.searchParams.get("next"));

  if (tokenHash && type && ALLOWED_TYPES.has(type)) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
      if (!error) return NextResponse.redirect(new URL(next, request.url));
    } catch {
      // Fall through to the generic sign-in error below.
    }
  }

  const signIn = new URL("/signin", request.url);
  signIn.searchParams.set("error", "confirmation");
  return NextResponse.redirect(signIn);
}
