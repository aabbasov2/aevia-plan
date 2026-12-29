"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AuthHeading,
  AuthShell,
  AuthStep,
  CodeField,
  EmailField,
  FormError,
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
} from "@/components/auth/AuthShell";
import { createClient } from "@/lib/supabase/client";
import { isValidOtpCode } from "@/lib/otp-code";
import { Turnstile, captchaConfigured } from "@/components/auth/Turnstile";

export default function ForgotPasswordPage() {
  const router = useRouter();
  const params = useAuthParams();
  const [step, setStep] = useState<"email" | "reset">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [codeError, setCodeError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const cooldown = useCooldown(45);
  const headingRef = useHeadingFocus(step);

  useEffect(() => {
    if (params.email) setEmail((current) => current || params.email);
  }, [params.email]);

  async function sendCode(token: string) {
    // Generic response either way so account existence is not revealed.
    // Supabase verifies the Turnstile token server-side (single-use).
    await createClient().auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/auth/confirm?next=/reset-password`,
      ...(token ? { captchaToken: token } : {}),
    });
    setCaptchaReset((n) => n + 1);
  }

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setEmailError(isValidEmail(email) ? "" : "Enter a valid email address.");
    if (!isValidEmail(email)) return;
    if (captchaConfigured && !captchaToken) {
      return setFormError("Please complete the human verification below, then try again.");
    }
    setBusy(true);
    setFormError("");
    try {
      await sendCode(captchaToken);
    } catch {
      // Keep the response generic so account existence is not revealed.
    } finally {
      setBusy(false);
      setStep("reset");
      cooldown.start();
    }
  }

  async function resend() {
    if (busy || cooldown.remaining > 0) return;
    if (captchaConfigured && !captchaToken) {
      return setStatus("Please complete the human verification below, then resend.");
    }
    setBusy(true);
    setStatus("");
    try {
      await sendCode(captchaToken);
      setStatus("If an account exists for that address, a new code is on its way.");
      cooldown.start();
    } catch {
      setStatus("If an account exists for that address, a new code is on its way.");
      cooldown.start();
    } finally {
      setBusy(false);
    }
  }

  async function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setCodeError(isValidOtpCode(code) ? "" : "Enter the email code from your email.");
    setPasswordError(
      password.length >= 12 ? "" : `Add ${12 - password.length} more character${12 - password.length === 1 ? "" : "s"}.`,
    );
    if (!isValidOtpCode(code) || password.length < 12) return;
    setBusy(true);
    setFormError("");
    try {
      const supabase = createClient();
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email: email.trim(),
        token: code,
        type: "recovery",
      });
      if (verifyError) {
        setCodeError(mapAuthError(verifyError, "That code is wrong or has expired. Check it, or request a new one."));
        return;
      }
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) {
        setFormError(mapAuthError(updateError, "We couldn’t save your new password. Try again."));
        return;
      }
      router.replace(params.next);
      router.refresh();
    } catch {
      setFormError("You appear to be offline, or password reset is unavailable right now. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  if (step === "reset") {
    return (
      <AuthShell>
        <AuthStep stepKey="reset">
        <AuthHeading
          headingRef={headingRef}
          title="Choose a new password"
          subcopy={`If an Aevia account exists for ${email.trim()}, we’ve sent a email code.`}
        />
        <form className="mt-8 flex flex-col gap-4" onSubmit={submitReset} aria-busy={busy} noValidate>
          <CodeField id="forgot-code" value={code} onChange={setCode} error={codeError} />
          <PasswordField
            id="forgot-password"
            label="New password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            hint="12 characters or more. A short phrase works well."
            error={passwordError}
          />
          <FormError message={formError} />
          <p aria-live="polite" className="text-[13px] text-fg-muted">{status}</p>
          <Turnstile onToken={setCaptchaToken} resetSignal={captchaReset} />
          <PrimaryButton busy={busy} busyLabel="Checking…" className="mt-2">Save password</PrimaryButton>
        </form>
        <div className="mt-4 space-y-3 text-[14px] text-fg-muted">
          <p>
            Didn’t get it?{" "}
            <button type="button" disabled={cooldown.remaining > 0 || busy} onClick={resend} className={`${linkClass} disabled:cursor-not-allowed disabled:text-fg-muted disabled:no-underline`}>
              {cooldown.remaining > 0 ? `Resend code in ${cooldown.remaining}s` : "Resend code"}
            </button>
          </p>
          <p>
            <button type="button" onClick={() => setStep("email")} className={linkClass}>Change email</button>
          </p>
          <p>
            <Link href={authHref("/signin", email, params.next)} className={linkClass}>Back to sign in</Link>
          </p>
        </div>
        </AuthStep>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <AuthStep stepKey="email">
      <AuthHeading
        headingRef={headingRef}
        title="Reset your password"
        subcopy="Enter your account email and we’ll send you a email code."
      />
      <div className="mt-8">
        {authConfigured ? (
          <form className="flex flex-col gap-4" onSubmit={submitEmail} aria-busy={busy} noValidate>
            <EmailField id="forgot-email" value={email} onChange={setEmail} error={emailError} />
            <Turnstile onToken={setCaptchaToken} resetSignal={captchaReset} />
            <FormError message={formError} />
            <PrimaryButton busy={busy} busyLabel="Sending code…" className="mt-2">Send code</PrimaryButton>
          </form>
        ) : (
          <NotConfigured />
        )}
        <p className="mt-6 text-[14px] text-fg-muted">
          Remembered it?{" "}
          <Link href={authHref("/signin", email, params.next)} className={linkClass}>Sign in</Link>
        </p>
      </div>
      </AuthStep>
    </AuthShell>
  );
}
