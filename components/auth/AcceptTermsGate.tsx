"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AuthHeading, AuthShell, FormError, PrimaryButton, linkClass } from "./AuthShell";
import { hasRecordedAcceptance } from "./terms-acceptance";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/public-routes";
import { routeAfterAuth } from "@/lib/onboarding-gate";

// 18+/Terms gate for returns through /auth/callback (Google sign-in, email
// confirmation links) with no recorded acceptance. Rendered from
// /signup?acceptTerms=1 (a known public route; middleware exempts the
// gate URL from the signed-in redirect). Declaration only, no ID
// check. Already-recorded users pass straight through; declining signs
// the session out rather than letting an unaccepted account into the app.
export function AcceptTermsGate({ next: rawNext }: { next: string }) {
  const router = useRouter();
  const next = safeNextPath(rawNext, "/onboarding");
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  // After acceptance, a user who never onboarded (new Google account)
  // continues into onboarding once, not straight to /today.
  const [destination, setDestination] = useState(next);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { data } = await createClient().auth.getUser();
        if (cancelled) return;
        if (!data.user) {
          router.replace("/signin");
          return;
        }
        setDestination(routeAfterAuth(next, data.user.user_metadata, data.user.created_at));
        if (hasRecordedAcceptance(data.user.app_metadata, data.user.user_metadata)) {
          router.replace(routeAfterAuth(next, data.user.user_metadata, data.user.created_at));
          router.refresh();
          return;
        }
      } catch { /* show the gate; submit will surface any real error */ }
      if (!cancelled) setReady(true);
    })();
    return () => { cancelled = true; };
  }, [next, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (!checked) {
      setError("Please confirm you are 18 or over and accept the Terms and Privacy Policy to continue.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/account/terms-acceptance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accepted: true, age18: true }),
      });
      if (!res.ok) {
        const payload = await res.json().catch(() => null);
        setError(payload?.error ?? "Acceptance could not be recorded. Try again in a moment.");
        return;
      }
      await createClient().auth.refreshSession().catch(() => undefined);
      router.replace(destination);
      router.refresh();
    } catch {
      setError("You appear to be offline. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function decline() {
    if (busy) return;
    setBusy(true);
    try { await createClient().auth.signOut(); } catch { /* still leave */ }
    router.replace("/signin");
    router.refresh();
  }

  return (
    <AuthShell hideThemeToggle>
      <AuthHeading
        title="Before you continue"
        subcopy="Aevia is for people aged 18 or over. One confirmation and you're in — no ID check."
      />
      {ready ? (
        <form className="mt-8 flex flex-col gap-4" onSubmit={submit} aria-busy={busy} noValidate>
          <label htmlFor="accept-terms" className="flex cursor-pointer items-start gap-3 text-[14px] leading-5 text-fg-muted">
            <input
              id="accept-terms"
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-[var(--border-input)] bg-surface accent-[var(--gold)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)]"
            />
            <span>
              I am 18 or over and agree to the <Link href="/terms" className={linkClass}>Terms</Link> and{" "}
              <Link href="/privacy" className={linkClass}>Privacy Policy</Link>.
            </span>
          </label>
          <FormError message={error} />
          <PrimaryButton busy={busy} busyLabel="Recording…" className="mt-2">
            Continue to Aevia
          </PrimaryButton>
          <button type="button" onClick={decline} disabled={busy} className={`${linkClass} text-center text-[14px]`}>
            I don’t agree — sign me out
          </button>
        </form>
      ) : (
        <p className="mt-8 text-[14px] text-fg-muted" aria-live="polite">Checking your account…</p>
      )}
    </AuthShell>
  );
}
