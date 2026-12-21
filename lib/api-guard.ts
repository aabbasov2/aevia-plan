import { NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/rate-limit";
import { createClient } from "@/lib/supabase/server";

export async function requireApiUser(request: Request, bucket: string, limit = 30) {
  let userId = "";
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return { response: NextResponse.json({ error: "Sign in to use Aevia." }, { status: 401 }) };
    }
    userId = data.user.id;
  } catch {
    return { response: NextResponse.json({ error: "Aevia is not configured yet." }, { status: 503 }) };
  }

  const forwardedFor = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const key = `${bucket}:${userId}:${forwardedFor ?? "unknown"}`;
  const result = checkRateLimit(key, limit, 60_000);
  if (!result.allowed) {
    return {
      response: NextResponse.json(
        { error: "Too many requests. Please wait a moment and try again." },
        { status: 429, headers: { "Retry-After": String(result.retryAfterSeconds) } },
      ),
    };
  }
  return { userId };
}
