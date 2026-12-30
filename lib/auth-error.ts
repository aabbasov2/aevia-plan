export function mapAuthError(
  error: { message?: string; status?: number; code?: string } | null,
  fallback: string,
) {
  const message = (error?.message ?? "").toLowerCase();
  const code = (error?.code ?? "").toLowerCase();
  if (code === "signup_disabled" || message.includes("signups not allowed") || message.includes("signup is disabled")) {
    return "New sign-ups are temporarily disabled. Sign in if you already have an account, or try again shortly.";
  }
  if (code === "email_not_confirmed" || message.includes("email not confirmed")) {
    return "Your email isn’t confirmed yet. Enter the code we sent you, or resend it below.";
  }
  if (error?.status === 429 || message.includes("rate limit") || message.includes("too many")) {
    return "Too many attempts. Wait a minute, then try again.";
  }
  if (message.includes("fetch") || message.includes("network")) {
    return "You appear to be offline. Check your connection and try again.";
  }
  if (message.includes("expired") || (message.includes("invalid") && message.includes("token"))) {
    return "That code is wrong or has expired. Check it, or request a new one.";
  }
  return fallback;
}
