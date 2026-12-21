"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { createClient } from "@/lib/supabase/client";

export default function ResetPasswordPage() {
  const router = useRouter();
  const [ready, setReady] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    createClient().auth.getUser()
      .then(({ data }) => setReady(Boolean(data.user)))
      .catch(() => setReady(false));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (password.length < 12) return setError("Choose a password with at least 12 characters.");
    if (password !== confirm) return setError("The passwords don’t match.");
    setBusy(true);
    setError("");
    const { error: updateError } = await createClient().auth.updateUser({ password });
    setBusy(false);
    if (updateError) return setError("We couldn’t update your password. Request a new reset link and try again.");
    router.replace("/today");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-12">
      <section className="card w-full max-w-[420px] p-6 sm:p-8">
        <AeviaWordmark size="md" />
        <h1 className="mt-8 text-[22px] font-medium text-fg">Choose a new password</h1>
        {ready === null ? <p className="mt-4 text-[13px] text-fg-muted">Checking your reset link…</p> : !ready ? (
          <>
            <p role="alert" className="mt-4 rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2.5 text-[12px] leading-5 text-[#efa2ab]">This reset link is invalid or has expired.</p>
            <Link href="/forgot-password" className="btn btn-gold mt-6 h-11 w-full justify-center">Request a new link</Link>
          </>
        ) : (
          <form className="mt-6 space-y-4" onSubmit={submit}>
            <label className="block text-[12px] font-medium text-fg-muted">New password
              <input className="input mt-1.5" type="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <label className="block text-[12px] font-medium text-fg-muted">Confirm new password
              <input className="input mt-1.5" type="password" autoComplete="new-password" minLength={12} required value={confirm} onChange={(event) => setConfirm(event.target.value)} />
            </label>
            {error && <p role="alert" className="rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2.5 text-[12px] text-[#efa2ab]">{error}</p>}
            <button type="submit" disabled={busy} className="btn btn-gold h-11 w-full justify-center">{busy ? "Saving…" : "Save new password"}</button>
          </form>
        )}
      </section>
    </main>
  );
}
