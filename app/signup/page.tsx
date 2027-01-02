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
  primaryButtonClass,
  useAuthParams,
  useCooldown,
  useHeadingFocus,
  AUTH_SUCCESS_MS,
  inputClass,
  markAuthReveal,
} from "@/components/auth/AuthShell";
import { createClient } from "@/lib/supabase/client";
import { isValidOtpCode } from "@/lib/otp-code";
import { Turnstile, captchaConfigured } from "@/components/auth/Turnstile";
import { prefersReducedMotion } from "@/components/ui/transitions";
import { track } from "@/lib/analytics";
import { acceptanceRecord } from "@/components/auth/terms-acceptance";
import { AcceptTermsGate } from "@/components/auth/AcceptTermsGate";
import { bindIntentToUser, makeIntent, readIntent, saveIntent } from "@/lib/intent";
import { aiFetch } from "@/lib/ai-busy";
import { signupsOpen } from "@/lib/launch-gate";

export default function SignUpPage() {
  const router = useRouter();
  const params = useAuthParams();
  const [step, setStep] = useState<"intent" | "estimate" | "form" | "code">("intent");
  const [estimate, setEstimate] = useState<{ durationMinutes: number; sessionMinutes: number; sessions: number; deadline?: string; confidence: number; rationale: string; source: "ai" | "fallback" } | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [intent, setIntent] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState("");
  const [passwordError, setPasswordError] = useState("");
  const [termsError, setTermsError] = useState("");
  const [codeError, setCodeError] = useState("");
  const [codeState, setCodeState] = useState<CodeState>("idle");
  const [codeAttempts, setCodeAttempts] = useState(0);
  const [formError, setFormError] = useState("");
  const [status, setStatus] = useState("");
  const [success, setSuccess] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const [acceptGate, setAcceptGate] = useState(false);
  // Read synchronously on first render so the terms-acceptance flow
  // never flashes the closed state below (and the closed state never
  // flashes a signup form). The effect further down keeps acceptGate in
  // sync for the same parameter.
  const [termsFlow] = useState(
    () => typeof window !== "undefined" && new URLSearchParams(window.location.search).get("acceptTerms") === "1",
  );
  const cooldown = useCooldown(45);
  const headingRef = useHeadingFocus(step);
  async function estimateIntent(value: string) {
    setEstimating(true);
    try {
      const r = await aiFetch("/api/ai/estimate-task", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: value, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }) });
      const data = await r.json();
      if (data && typeof data.durationMinutes === "number") { setEstimate(data); setEstimating(false); setStep("estimate"); return; }
    } catch { /* fallback below */ }
    const carried = makeIntent(value, "signup"); if (carried) saveIntent(carried); setStep("form");
    setEstimating(false);
  }

  useEffect(() => {
    if (params.email) setEmail((current) => current || params.email);
  }, [params.email]);

  // Return from /auth/callback (Google / email link) with no recorded
  // 18+/Terms acceptance: show the declaration gate instead of signup.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("acceptTerms") === "1") {
      setAcceptGate(true);
    }
  }, []);

  // The checkbox was just ticked in this flow; once a session exists,
  // stamp the acceptance server-side into app_metadata (the only record
  // trusted as proof). Fail-soft: if stamping is unavailable the user is
  // re-gated at next sign-in rather than trapped here.
  async function stampAcceptance() {
    try {
      await fetch("/api/account/terms-acceptance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accepted: true, age18: true }),
      });
    } catch { /* re-gated at next sign-in */ }
  }

  async function finishSignup() {
    // Bind the carried first-intent to this account so it can never
    // prefill a different account on a shared browser (QA P1 #3).
    try {
      const { data } = await createClient().auth.getUser();
      if (data.user?.id) bindIntentToUser(data.user.id);
    } catch { /* onboarding claim still binds it */ }
    if (!prefersReducedMotion()) {
      setSuccess(true); // Arc legs extend and cover the screen
      await new Promise((resolve) => window.setTimeout(resolve, AUTH_SUCCESS_MS));
      markAuthReveal();
    }
    router.replace(!params.next || params.next === "/today" ? "/onboarding" : params.next);
    router.refresh();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = email.trim();
    setEmailError(isValidEmail(trimmed) ? "" : "Enter a valid email address.");
    setPasswordError(
      password.length >= 12 ? "" : `Add ${12 - password.length} more character${12 - password.length === 1 ? "" : "s"}.`,
    );
    setTermsError(accepted ? "" : "Please accept the Terms and Privacy Policy to continue.");
    if (!isValidEmail(trimmed) || password.length < 12 || !accepted) return;
    if (captchaConfigured && !captchaToken) {
      return setFormError("Please complete the human verification below, then try again.");
    }
    if (!authConfigured) return setFormError("Aevia authentication is not configured yet.");
    setBusy(true); track("signup_started");
    setFormError("");
    try {
      const { data, error } = await createClient().auth.signUp({
        email: trimmed,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/confirm?next=${encodeURIComponent(params.next === "/today" ? "/onboarding" : params.next)}`,
          data: {
            ...(readIntent() ? { first_intent: readIntent() } : {}),
            // 18+ declaration + Terms/Privacy acceptance, recorded with
            // timestamp + version (checkbox above is required to submit).
            terms_acceptance: acceptanceRecord("email"),
          },
          ...(captchaToken ? { captchaToken } : {}),
        },
      });
      if (error) {
        setCaptchaReset((n) => n + 1); // token is single-use; get a fresh one
        setFormError(mapAuthError(error, "We couldn’t create your account. Check your details and try again."));
        return;
      }
      if (!data.session && data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
        setFormError("This email already has an Aevia account. Sign in below, or use Forgot password — no new code was sent.");
        return;
      }
      if (data.session) {
        await stampAcceptance();
        track("signup_completed", { method: "email" });
        setStatus("Welcome to Aevia");
        await finishSignup();
        return;
      }
      setStep("code");
      cooldown.start();
    } catch {
      setFormError("You appear to be offline, or sign-up is unavailable right now. Try again in a moment.");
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
      await stampAcceptance();
      track("signup_completed", { method: "email" });
      await finishSignup();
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
    setStatus("");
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

  if (acceptGate || termsFlow) {
    return <AcceptTermsGate next={params.next} />;
  }

  // Private-launch gate (Aziz, 2 Jan 2027): public signup is closed —
  // /signup renders the closed state, with no form and no Google button,
  // so nothing on this page can create an account. The legacy
  // multi-step flow below stays for reopening (flip signupsOpen in
  // lib/launch-gate.ts); the terms-acceptance flow above remains the
  // only live path, and it serves existing accounts only.
  if (!signupsOpen()) {
    return <SignupClosed />;
  }

  if (step === "code") {
    return (
      <AuthShell intent={intent} hideThemeToggle success={success}>
        <AuthStep stepKey="code">
        <AuthHeading
          headingRef={headingRef}
          title="Check your email"
          subcopy={`If this address is new to Aevia, we’ve sent a email code to ${email.trim()}.`}
        />
        <form className="mt-8 flex flex-col gap-4" onSubmit={confirm} aria-busy={busy} noValidate>
          <CodeField id="signup-code" value={code} onChange={(value) => { setCode(value); if (codeState === "wrong") setCodeState("idle"); }} error={codeError} state={codeState} attempts={codeAttempts} />
          <FormError message={formError} />
          <p aria-live="polite" className="text-[13px] text-fg-muted">{status}</p>
          <PrimaryButton busy={busy} busyLabel={codeState === "correct" || success ? "Signed in" : "Checking…"} className="mt-2">Confirm email</PrimaryButton>
        </form>
        <div className="mt-4 space-y-3 text-[14px] text-fg-muted">
          <p>
            Didn’t get it?{" "}
            <button type="button" disabled={cooldown.remaining > 0 || busy} onClick={resend} className={`${linkClass} disabled:cursor-not-allowed disabled:text-fg-muted disabled:no-underline`}>
              {cooldown.remaining > 0 ? `Resend code in ${cooldown.remaining}s` : "Resend code"}
            </button>
          </p>
          <p>
            <button type="button" onClick={() => { setStep("form"); setCode(""); setCodeError(""); }} className={linkClass}>
              Change email
            </button>
          </p>
          <p>
            Already registered?{" "}
            <Link href={authHref("/signin", email, params.next)} className={linkClass}>Sign in</Link>
          </p>
        </div>
        </AuthStep>
      </AuthShell>
    );
  }

  if (step === "estimate" && estimate) {
    const hours = Math.round(estimate.durationMinutes / 6) / 10;
    const save = () => { const carried = makeIntent(intent, "signup", { durationMinutes: estimate.durationMinutes, deadline: estimate.deadline, sessionMinutes: estimate.sessionMinutes, confidence: estimate.confidence, rationale: estimate.rationale, estimateSource: estimate.source }); if (carried) saveIntent(carried); setStep("form"); };
    return (
      <AuthShell intent={intent} hideThemeToggle success={success}>
        <AuthStep stepKey="estimate">
          <AuthHeading headingRef={headingRef} title="Here’s my estimate" subcopy="You didn’t give a length, so Aevia estimated it. Change anything that’s wrong." />
          <form className="mt-8 flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <p className="text-[15px] leading-6">“{intent}” looks like <b>{hours}h</b> in <b>{estimate.sessions} session{estimate.sessions === 1 ? "" : "s"}</b> of about {estimate.sessionMinutes} minutes{estimate.deadline ? <>, due <b>{new Date(estimate.deadline).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })}</b></> : ""}.</p>
            <p className="text-[13px] leading-5 text-fg-muted">{estimate.source === "ai" ? "AI estimate" : "Estimate"} · confidence {Math.round(estimate.confidence * 100)}% — {estimate.rationale}</p>
            <label className="text-[13px]">Hours it will take<input type="number" min="0.25" max="40" step="0.25" value={hours} onChange={(e) => { const mins = Math.max(15, Math.round(Number(e.target.value) * 60)); setEstimate({ ...estimate, durationMinutes: mins, sessions: Math.max(1, Math.ceil(mins / estimate.sessionMinutes)) }); }} className={`${inputClass} mt-1.5`} /></label>
            <label className="text-[13px]">Deadline (optional)<input type="datetime-local" value={estimate.deadline ? new Date(new Date(estimate.deadline).getTime() - new Date(estimate.deadline).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""} onChange={(e) => setEstimate({ ...estimate, deadline: e.target.value ? new Date(e.target.value).toISOString() : undefined })} className={`${inputClass} mt-1.5`} /></label>
            <PrimaryButton busy={false} busyLabel="…" className="mt-2">Looks right — create account</PrimaryButton>
            <button type="button" onClick={() => setStep("intent")} className={`${linkClass} text-[14px]`}>Change the task</button>
          </form>
        </AuthStep>
      </AuthShell>
    );
  }

  if (step === "intent") {
    return (
      <AuthShell intent={intent} hideThemeToggle success={success}>
        <AuthStep stepKey="intent">
          <AuthHeading headingRef={headingRef} title="What’s been waiting for time?" subcopy="Built for working students. Your first plan takes two minutes." />
          <form className="mt-8 flex flex-col gap-4" onSubmit={(event) => { event.preventDefault(); const value = intent.trim().slice(0, 200); setIntent(value); if (value) void estimateIntent(value); else setStep("form"); }} noValidate>
            <div>
              <label htmlFor="signup-intent" className="mb-1.5 block text-[12px] font-medium leading-4 tracking-[0.01em]">One thing you need time for</label>
              <input id="signup-intent" className={inputClass} value={intent} maxLength={200} onChange={(event) => setIntent(event.target.value.slice(0, 200))} placeholder="Finish my essay by Friday" autoComplete="off" />
              <p className="mt-1.5 text-[12px] leading-[18px] text-fg-muted">We’ll keep your words for your first plan. Nothing is scheduled yet.</p>
            </div>
            <PrimaryButton busy={estimating} busyLabel="Estimating…" className="mt-2">Make time for it</PrimaryButton>
          </form>
          <button type="button" onClick={() => setStep("form")} className={`${linkClass} mt-5 text-[14px]`}>Just create my account</button>
          <p className="mt-6 text-[14px] text-fg-muted">Already have an account? <Link href={authHref("/signin", email, params.next)} className={linkClass}>Sign in</Link></p>
        </AuthStep>
      </AuthShell>
    );
  }

  return (
    <AuthShell intent={intent} hideThemeToggle success={success}>
      <AuthStep stepKey="form">
      <AuthHeading headingRef={headingRef} title={intent.trim() ? "Let’s find time for it." : "Find time for what matters"} subcopy={intent.trim() ? "Create your free account." : "Built for working students. Your first plan takes two minutes."} />
      <div className="mt-8">
        {authConfigured ? (
          <>
            <GoogleButton next={params.next === "/today" ? "/onboarding" : params.next} onError={setFormError} termsNotice />
            <form className="flex flex-col gap-4" onSubmit={submit} aria-busy={busy} noValidate>
              <EmailField id="signup-email" value={email} onChange={setEmail} error={emailError} />
              <PasswordField
                id="signup-password"
                label="Password"
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                hint="12 characters or more. A short phrase works well."
                error={passwordError}
              />
              <div>
                <label htmlFor="signup-terms" className="flex cursor-pointer items-start gap-3 text-[14px] leading-5 text-fg-muted">
                  <input
                    id="signup-terms"
                    type="checkbox"
                    checked={accepted}
                    onChange={(event) => setAccepted(event.target.checked)}
                    aria-invalid={Boolean(termsError)}
                    aria-describedby={termsError ? "signup-terms-error" : undefined}
                    className="mt-0.5 h-5 w-5 shrink-0 rounded border-[var(--border-input)] bg-surface accent-[var(--gold)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)]"
                  />
                  <span>
                    I am 18 or over and agree to the <Link href="/terms" className={linkClass}>Terms</Link> and{" "}
                    <Link href="/privacy" className={linkClass}>Privacy Policy</Link>.
                  </span>
                </label>
                {termsError ? (
                  <p id="signup-terms-error" role="alert" className="mt-1.5 text-[13px] leading-5 text-[var(--danger)]">{termsError}</p>
                ) : null}
              </div>
              <Turnstile onToken={setCaptchaToken} resetSignal={captchaReset} />
              <FormError message={formError} />
              <PrimaryButton busy={busy} busyLabel={success ? "Welcome to Aevia" : "Creating account…"} className="mt-2">Create free account</PrimaryButton>
              <p className="text-center text-[12px] leading-[18px] text-fg-muted">Students get their first month free. No card needed.</p>
              <p className="text-center text-[12px] leading-[18px] text-fg-muted">Your plan stays private. Calendar access is only asked when you connect it.</p>
            </form>
          </>
        ) : (
          <NotConfigured />
        )}
        <p className="mt-6 text-[14px] text-fg-muted">
          Already have an account?{" "}
          <Link href={authHref("/signin", email, params.next)} className={linkClass}>Sign in</Link>
        </p>
      </div>
      </AuthStep>
    </AuthShell>
  );
}

/**
 * Private-launch closed state for /signup (mockup set gate-stranger-view
 * 2027-01-02 §4): the auth stage, a plain explanation, the waitlist
 * button, and the sign-in route for existing accounts. No form, no
 * Google button — nothing here can create an account.
 */
function SignupClosed() {
  return (
    <AuthShell hideThemeToggle>
      <AuthStep stepKey="closed">
        <AuthHeading
          title="Signups are closed — for now"
          subcopy="Aevia is in private launch while we finish the last pieces. Join the waitlist and we’ll email you the moment signups open."
        />
        <div className="mt-8">
          <Link href="/#waitlist" className={primaryButtonClass}>Join the waitlist</Link>
          <p className="mt-6 text-[14px] text-fg-muted">
            Already have an account?{" "}
            <Link href="/signin" className={linkClass}>Sign in</Link>
          </p>
        </div>
      </AuthStep>
    </AuthShell>
  );
}
