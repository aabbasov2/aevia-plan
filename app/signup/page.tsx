"use client";

import { FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, MailCheck, Sparkles } from "lucide-react";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { createClient } from "@/lib/supabase/client";

export default function SignUpPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [checkEmail, setCheckEmail] = useState(false);
  const configured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !configured) return;
    if (password.length < 12) {
      setError("Choose a password with at least 12 characters.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const supabase = createClient();
      const { data, error: authError } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: {
          data: { full_name: name.trim() },
          emailRedirectTo: `${window.location.origin}/auth/callback?next=/today`,
        },
      });
      if (authError) {
        setError(authError.message.toLowerCase().includes("already")
          ? "An account with this email may already exist. Try signing in instead."
          : "We couldn’t create your account. Check your details and try again.");
        return;
      }
      if (data.session) {
        router.replace("/today");
        router.refresh();
        return;
      }
      setCheckEmail(true);
    } catch {
      setError("Sign-up is unavailable right now. Please try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-12">
      <section className="card w-full max-w-[440px] p-6 sm:p-8">
        <AeviaWordmark size="md" />
        {checkEmail ? (
          <div className="mt-10 text-center">
            <MailCheck className="mx-auto text-gold" size={34} />
            <h1 className="mt-4 text-[24px] font-medium text-fg">Check your email</h1>
            <p className="mt-3 text-[14px] leading-6 text-fg-muted">We sent a confirmation link to <span className="text-fg">{email.trim()}</span>. Open it to activate your account and start planning.</p>
            <Link href="/signin" className="btn btn-gold mt-7 h-11 w-full justify-center">Go to sign in</Link>
          </div>
        ) : (
          <>
            <div className="mt-8 flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gold)]/15 text-gold"><Sparkles size={18} /></span>
              <div>
                <h1 className="text-[22px] font-medium text-fg">Create your account</h1>
                <p className="mt-0.5 text-[12px] text-fg-muted">Free during the MVP beta. No card required.</p>
              </div>
            </div>
            {!configured ? (
              <p role="alert" className="mt-6 rounded-xl border border-rose-300/20 bg-rose-300/5 p-3.5 text-[13px] leading-5 text-fg-muted">Aevia authentication is not configured yet.</p>
            ) : (
              <form className="mt-6 space-y-4" onSubmit={submit}>
                <label className="block text-[12px] font-medium text-fg-muted">Your name
                  <input className="input mt-1.5" name="name" autoComplete="name" maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} />
                </label>
                <label className="block text-[12px] font-medium text-fg-muted">Email address
                  <input className="input mt-1.5" type="email" name="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
                </label>
                <label className="block text-[12px] font-medium text-fg-muted">Password
                  <span className="relative mt-1.5 block">
                    <input className="input pr-11" type={visible ? "text" : "password"} name="password" autoComplete="new-password" minLength={12} required value={password} onChange={(event) => setPassword(event.target.value)} />
                    <button type="button" className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-fg-subtle hover:text-fg" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                  </span>
                  <span className="mt-1.5 block text-[11px] font-normal text-fg-subtle">At least 12 characters.</span>
                </label>
                <label className="flex items-start gap-2.5 text-[12px] leading-5 text-fg-muted">
                  <input type="checkbox" required className="mt-1 accent-[var(--gold)]" />
                  <span>I agree to the <Link href="/terms" className="text-gold hover:underline">Terms</Link> and <Link href="/privacy" className="text-gold hover:underline">Privacy Policy</Link>.</span>
                </label>
                {error && <p role="alert" className="rounded-lg border border-rose-300/20 bg-rose-300/5 px-3 py-2.5 text-[12px] text-[#efa2ab]">{error}</p>}
                <button type="submit" disabled={busy} className="btn btn-gold h-11 w-full justify-center">{busy ? "Creating account…" : "Create account"}</button>
              </form>
            )}
            <p className="mt-6 text-center text-[12px] text-fg-muted">Already have an account? <Link href="/signin" className="text-gold hover:underline">Sign in</Link></p>
          </>
        )}
      </section>
    </main>
  );
}
