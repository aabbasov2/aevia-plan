"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { MailCheck } from "lucide-react";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { createClient } from "@/lib/supabase/client";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await createClient().auth.resetPasswordForEmail(email.trim(), {
        redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      });
    } catch {
      // Keep the response generic so account existence is not revealed.
    } finally {
      setBusy(false);
      setSent(true);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-12">
      <section className="card w-full max-w-[420px] p-6 sm:p-8">
        <AeviaWordmark size="md" />
        {sent ? (
          <div className="mt-10 text-center">
            <MailCheck className="mx-auto text-gold" size={34} />
            <h1 className="mt-4 text-[24px] font-medium text-fg">Check your email</h1>
            <p className="mt-3 text-[14px] leading-6 text-fg-muted">If an Aevia account exists for that address, we sent a password reset link.</p>
            <Link href="/signin" className="btn btn-gold mt-7 h-11 w-full justify-center">Back to sign in</Link>
          </div>
        ) : (
          <>
            <h1 className="mt-8 text-[22px] font-medium text-fg">Reset your password</h1>
            <p className="mt-2 text-[13px] leading-6 text-fg-muted">Enter your account email and we’ll send you a secure reset link.</p>
            <form className="mt-6 space-y-4" onSubmit={submit}>
              <label className="block text-[12px] font-medium text-fg-muted">Email address
                <input className="input mt-1.5" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
              <button type="submit" disabled={busy} className="btn btn-gold h-11 w-full justify-center">{busy ? "Sending…" : "Send reset link"}</button>
            </form>
            <p className="mt-6 text-center text-[12px] text-fg-muted"><Link href="/signin" className="text-gold hover:underline">Back to sign in</Link></p>
          </>
        )}
      </section>
    </main>
  );
}
