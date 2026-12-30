import type { EmailOtpType } from "@supabase/supabase-js";
import { safeNextPath } from "./public-routes.ts";

const ALLOWED = new Set<string>(["signup","recovery","invite","email_change","email","magiclink"]);
export type AuthLink = { kind:"code"; code:string; next:string } | { kind:"token_hash"; tokenHash:string; type:EmailOtpType; next:string } | { kind:"invalid"; next:string };
export function parseAuthLink(params: URLSearchParams): AuthLink {
  const type = params.get("type");
  const fallback = type === "recovery" ? "/reset-password" : type === "signup" ? "/onboarding" : "/today";
  const rawNext = params.get("next");
  const next = rawNext ? safeNextPath(rawNext) : fallback;
  const code = params.get("code");
  if (code) return { kind:"code", code, next };
  const tokenHash = params.get("token_hash");
  if (tokenHash && type && ALLOWED.has(type)) return { kind:"token_hash", tokenHash, type: type as EmailOtpType, next };
  return { kind:"invalid", next };
}
