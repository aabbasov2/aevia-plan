"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AuthHeading,
  AuthShell,
  FormError,
  PasswordField,
  linkClass,
  mapAuthError,
  primaryButtonClass,
  PrimaryButton,
  useAuthParams,
} from "@/components/auth/AuthShell";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const params = useAuthParams();
  const [ready, setReady] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [passwordError, setPasswordError] = useState("");
  const [confirmError, setConfirmError] = useState("");
  const [formError, setFormError] = useState("");

  useEffect(() => {
    createClient().auth.getUser()
      .then(({ data }) => setReady(Boolean(data.user)))
      .catch(() => setReady(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setPasswordError(
      password.length >= 12 ? "" : `Add ${12 - password.length} more character${12 - password.length === 1 ? "" : "s"}.`,
    );
    setConfirmError(password === confirm ? "" : "The passwords don’t match.");
    if (password.length < 12 || password !== confirm) return;
    setBusy(true);
    setFormError("");
    try {
      const { error } = await createClient().auth.updateUser({ password });
      if (error) {
        setFormError(mapAuthError(error, "We couldn’t save your new password. Request a new code and try again."));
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

  return (
    <AuthShell>
      <AuthHeading title="Choose a new password" subcopy="12 characters or more. A short phrase works well." />
      <div className="mt-8">
        {ready === null ? (
          <p role="status" aria-live="polite" className="text-[14px] text-fg-muted">Checking your reset link…</p>
        ) : !ready ? (
          <>
            <FormError message="This reset link is invalid or has expired." />
            <Link href="/forgot-password" className={`${primaryButtonClass} mt-6`}>Request a new code</Link>
            <p className="mt-6 text-[14px] text-fg-muted">
              <Link href="/signin" className={linkClass}>Back to sign in</Link>
            </p>
          </>
        ) : (
          <form className="flex flex-col gap-4" onSubmit={submit} aria-busy={busy} noValidate>
            <PasswordField
              id="reset-password"
              label="New password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              error={passwordError}
            />
            <PasswordField
              id="reset-password-confirm"
              label="Confirm new password"
              value={confirm}
              onChange={setConfirm}
              autoComplete="new-password"
              error={confirmError}
            />
            <FormError message={formError} />
            <PrimaryButton busy={busy} busyLabel="Checking…" className="mt-2">Save password</PrimaryButton>
          </form>
        )}
      </div>
    </AuthShell>
  );
}
