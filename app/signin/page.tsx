"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AuthHeading,
  AuthShell,
  AuthStep,
  CodeField,
  CodeState,
  EmailField,
  FormError,
  GoogleButton,
  NotConfigured,
  PasswordField,
  authConfigured,
  authHref,
  isValidEmail,
  linkClass,
  mapAuthError,
  PrimaryButton,
  useAuthParams,
  useCooldown,
  useHeadingFocus,
  AUTH_SUCCESS_MS,
  markAuthReveal,
} from "@/components/auth/AuthShell";
import { createClient } from "@/lib/supabase/client";
import { isValidOtpCode } from "@/lib/otp-code";
import { prefersReducedMotion } from "@/components/ui/transitions";
import { hasRecordedAcceptance } from "@/components/auth/terms-acceptance";
import { routeAfterAuth } from "@/lib/onboarding-gate";

export default function SignInPage() {
  const router = useRouter();
  const params = useAuthParams();
  const [step, setStep] = useState<"form" | "code">("form");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [success, setSuccess] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeState, setCodeState] = useState<CodeState>("idle");
  const [codeAttempts, setCodeAttempts] = useState(0);
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");
  const cooldown = useCooldown(45);
  const headingRef = useHeadingFocus(step);
  const configured = authConfigured && params.configuration !== "missing";

  useEffect(() => {
    if (params.email) setEmail((current) => current || params.email);
    if (params.error === "confirmation") {
      setFormError("That confirmation link is invalid or has expired. Sign in, or create an account to get a new code.");
    }
  }, [params.email, params.error]);

  async function finishSignIn() {
    // 18+/Terms gate on the password/OTP path too (previously only the
    // Google/callback return was gated): no server-stamped acceptance
    // record -> declaration gate first. Lookup failure also gates; the
    // gate page re-checks and passes recorded users through.
    let recorded = false;
    let destination = params.next;
    try {
      const { data } = await createClient().auth.getUser();
      recorded = Boolean(data.user) &&
        hasRecordedAcceptance(data.user!.app_metadata, data.user!.user_metadata);
      // New/never-onboarded accounts (e.g. first Google sign-in via this
      // page, or an abandoned onboarding) go through onboarding once.
      if (data.user) destination = routeAfterAuth(params.next, data.user.user_metadata, data.user.created_at);
    } catch { recorded = false; }
    if (!recorded) {
      router.replace(`/signup?acceptTerms=1&next=${encodeURIComponent(destination)}`);
      router.refresh();
      return;
    }
    setSignedIn(true);
    if (!prefersReducedMotion()) {
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      setSuccess(true); // Arc legs extend and cover the screen
      await new Promise((resolve) => window.setTimeout(resolve, AUTH_SUCCESS_MS));
      markAuthReveal(); // Today opens through the Arc triangle
    }
    router.replace(destination);
    router.refresh();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = email.trim();
    setEmailError(isValidEmail(trimmed) ? "" : "Enter a valid email address.");
    if (!isValidEmail(trimmed)) return;
    if (!password) return setFormError("Enter your password.");
    setBusy(true);
    setFormError("");
    try {
      const { error } = await createClient().auth.signInWithPassword({ email: trimmed, password });
      if (error) {
        const message = error.message.toLowerCase();
        if (message.includes("email not confirmed") || message.includes("not confirmed")) {
          setStep("code");
          setStatus("Your email isn’t confirmed yet. Enter the code we sent you, or resend it below.");
          return;
        }
        setFormError(
          mapAuthError(error, "That email and password don’t match. Try again or reset your password."),
        );
        return;
      }
      await finishSignIn();
    } catch {
      setFormError("You appear to be offline, or sign-in is unavailable right now. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!isValidOtpCode(code)) return setCodeError("Enter the email code from your email.");
    setBusy(true);
    setCodeState("checking");
    setCodeError("");
    setFormError("");
    try {
      const { error } = await createClient().auth.verifyOtp({ email: email.trim(), token: code, type: "signup" });
      if (error) {
        setCodeAttempts((n) => n + 1);
        setCodeState("wrong");
        setCodeError(mapAuthError(error, "That code is wrong or has expired. Check it, or request a new one."));
        return;
      }
      setCodeState("correct"); // digits fold into the gold checkmark
      if (!prefersReducedMotion()) await new Promise((resolve) => window.setTimeout(resolve, 680));
      await finishSignIn();
    } catch {
      setCodeState("idle");
      setFormError("You appear to be offline, or confirmation is unavailable right now. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (busy || cooldown.remaining > 0) return;
    setBusy(true);
    setFormError("");
    try {
      const { error } = await createClient().auth.resend({ type: "signup", email: email.trim(), options: { emailRedirectTo: `${window.location.origin}/auth/confirm?next=/onboarding` } });
      if (error) {
        setFormError(mapAuthError(error, "We couldn’t resend the code. Try again in a moment."));
        return;
      }
      setStatus("New code sent.");
      setCodeAttempts(0);
      setCodeState("idle");
      setCode("");
      cooldown.start();
    } catch {
      setFormError("You appear to be offline. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (step === "code") {
    return (
      <AuthShell success={success}>
        <AuthStep stepKey="code">
        <AuthHeading
          headingRef={headingRef}
          title="Check your email"
          subcopy={`Enter the email code sent to ${email.trim()} to confirm your account.`}
        />
        <form className="mt-8 flex flex-col gap-4" onSubmit={confirm} aria-busy={busy} noValidate>
          <CodeField id="signin-code" value={code} onChange={(value) => { setCode(value); if (codeState === "wrong") setCodeState("idle"); }} error={codeError} state={codeState} attempts={codeAttempts} />
          <FormError message={formError} />
          <p aria-live="polite" className="text-[13px] text-fg-muted">{status}</p>
          <PrimaryButton busy={busy} busyLabel={codeState === "correct" || signedIn ? "Signed in" : "Checking…"} className="mt-2">Confirm email</PrimaryButton>
        </form>
        <div className="mt-4 space-y-3 text-[14px] text-fg-muted">
          <p>
            Didn’t get it?{" "}
            <button type="button" disabled={cooldown.remaining > 0 || busy} onClick={resend} className={`${linkClass} disabled:cursor-not-allowed disabled:text-fg-muted disabled:no-underline`}>
              {cooldown.remaining > 0 ? `Resend code in ${cooldown.remaining}s` : "Resend code"}
            </button>
          </p>
          <p>
            <button type="button" onClick={() => setStep("form")} className={linkClass}>Back to sign in</button>
          </p>
        </div>
        </AuthStep>
      </AuthShell>
    );
  }

  return (
    <AuthShell success={success}>
      <AuthStep stepKey="form">
      <AuthHeading headingRef={headingRef} title="Welcome back" subcopy="Your plan is where you left it." />
      {params.accountDataDeleted === "1" && (
        <p role="status" className="mt-6 rounded-xl border border-emerald-300/20 bg-emerald-300/5 px-4 py-3 text-[13px] leading-5 text-emerald-200">
          Your Aevia account and data were deleted.
          {params.googleRevoked === "0" && " We could not revoke Google Calendar access automatically — remove Aevia at myaccount.google.com/permissions."}
        </p>
      )}
      <div className="mt-8">
        {configured ? (
          <>
            <GoogleButton next={params.next} onError={setFormError} />
            <form className="flex flex-col gap-4" onSubmit={submit} aria-busy={busy} noValidate>
              <EmailField id="signin-email" value={email} onChange={setEmail} error={emailError} />
              <PasswordField
                id="signin-password"
                label="Password"
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
              />
              <FormError message={formError} />
              {params.error === "confirmation" && (
                <button
                  type="button"
                  disabled={busy || cooldown.remaining > 0}
                  onClick={async () => {
                    if (!isValidEmail(email.trim())) return setEmailError("Enter your email first, then resend.");
                    setStep("code");
                    await resend();
                  }}
                  className={`${linkClass} text-left text-[14px] disabled:cursor-not-allowed disabled:text-fg-muted disabled:no-underline`}
                >
                  Email me a new confirmation code
                </button>
              )}
              <PrimaryButton busy={busy} busyLabel={signedIn ? "Signed in" : "Signing in…"} className="mt-2">Sign in</PrimaryButton>
            </form>
            <p className="mt-5 text-[14px]">
              <Link href={authHref("/forgot-password", email, params.next)} className={linkClass}>Forgot password?</Link>
            </p>
          </>
        ) : (
          <NotConfigured />
        )}
        <p className="mt-6 text-[14px] text-fg-muted">
          New to Aevia?{" "}
          <Link href={authHref("/signup", email, params.next)} className={linkClass}>Create free account</Link>
        </p>
      </div>
      </AuthStep>
    </AuthShell>
  );
}
