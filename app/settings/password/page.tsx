"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { createClient } from "@/lib/supabase/client";
import { useProfile } from "@/components/shell/ProfileProvider";
import { GoogleCalendarSettingsCard } from "@/components/settings/GoogleCalendarSettingsCard";
import { PrivacyDataCard } from "@/components/settings/PrivacyDataCard";

export default function ChangePasswordPage() {
  const { displayName, loading: profileLoading, saveDisplayName } = useProfile();
  const [name, setName] = useState("");
  const [nameBusy, setNameBusy] = useState(false);
  const [nameMessage, setNameMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);

  useEffect(() => setName(displayName), [displayName]);

  async function submitName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNameBusy(true);
    setNameMessage(null);
    try {
      await saveDisplayName(name);
      setNameMessage({ kind: "success", text: "Your name is saved and will appear in your greeting." });
    } catch (error) {
      setNameMessage({ kind: "error", text: error instanceof Error ? error.message : "We couldn’t save your name." });
    } finally {
      setNameBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    if (newPassword.length < 12) {
      setMessage({ kind: "error", text: "Choose a password with at least 12 characters." });
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage({ kind: "error", text: "The new passwords don’t match." });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.updateUser({ password: newPassword, current_password: currentPassword });
      if (error) {
        setMessage({ kind: "error", text: "We couldn’t change the password. Check your current password and new password requirements, then try again." });
        return;
      }
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage({ kind: "success", text: "Password updated. You’re still signed in." });
    } catch {
      setMessage({ kind: "error", text: "Password change is unavailable right now. Please try again." });
    } finally {
      setBusy(false);
    }
  }

  return <main id="main-content" tabIndex={-1} className="min-h-screen px-5 py-8 sm:px-8 sm:py-10">
    <div className="mx-auto max-w-[620px]"><Link href="/today" className="inline-flex items-center gap-2 text-[12px] text-fg-muted hover:text-fg"><ArrowLeft size={14} />Back to Today</Link>
      <section className="card mt-6 p-6 sm:p-8"><AeviaWordmark size="md" /><h1 className="mt-8 text-[22px] font-medium text-fg">Account settings</h1>
        <form className="mt-5 space-y-3" onSubmit={submitName} aria-busy={nameBusy}>
          <label htmlFor="settings-name" className="flex items-center gap-2 text-[13px] font-medium text-fg"><UserRound size={16} className="text-gold" aria-hidden="true" />Your name</label>
          <p id="settings-name-hint" className="text-[11px] text-fg-muted">This name appears in your Today greeting.</p>
          <input id="settings-name" name="name" className="input" autoComplete="name" aria-describedby={nameMessage ? "settings-name-hint settings-name-message" : "settings-name-hint"} aria-invalid={nameMessage?.kind === "error"} maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} placeholder={profileLoading ? "Loading…" : "Your name"} />
          {nameMessage && <p id="settings-name-message" role={nameMessage.kind === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2.5 text-[12px] ${nameMessage.kind === "success" ? "border-emerald-300/20 bg-emerald-300/5 text-emerald-200" : "border-rose-300/20 bg-rose-300/5 text-[#efa2ab]"}`}>{nameMessage.text}</p>}
          <button type="submit" disabled={nameBusy || profileLoading} className="btn h-9">{nameBusy ? "Saving…" : "Save name"}</button>
        </form>
        <GoogleCalendarSettingsCard />
        <Link href="/membership" className="mt-7 flex items-center justify-between rounded-2xl border border-[var(--border)] p-5 text-fg hover:bg-[var(--surface-2)]"><span><span className="block text-[16px] font-medium">Membership</span><span className="mt-1 block text-[12px] text-fg-muted">Plan, AI allowance, billing, cancellation and withdrawal.</span></span><span className="text-gold">Open</span></Link>
        <PrivacyDataCard />
        <div className="my-7 h-px bg-[var(--border)]" />
        <div className="flex items-center gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gold)]/15 text-gold"><LockKeyhole size={18} /></span><div><h2 className="text-[18px] font-medium text-fg">Change password</h2><p className="mt-0.5 text-[12px] text-fg-muted">Verify your current password to continue.</p></div></div>
        <form className="mt-6 space-y-4" onSubmit={submit} aria-busy={busy}>
          <PasswordField id="settings-current-password" label="Current password" autoComplete="current-password" value={currentPassword} onChange={setCurrentPassword} visible={visible} />
          <PasswordField id="settings-new-password" label="New password" autoComplete="new-password" value={newPassword} onChange={setNewPassword} visible={visible} />
          <PasswordField id="settings-confirm-password" label="Confirm new password" autoComplete="new-password" value={confirmPassword} onChange={setConfirmPassword} visible={visible} />
          <button type="button" aria-pressed={visible} onClick={() => setVisible((value) => !value)} className="inline-flex items-center gap-2 text-[11px] text-fg-muted hover:text-fg">{visible ? <EyeOff size={13} /> : <Eye size={13} />}{visible ? "Hide passwords" : "Show passwords"}</button>
          {message && <p id="settings-password-message" role={message.kind === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2.5 text-[12px] ${message.kind === "success" ? "border-emerald-300/20 bg-emerald-300/5 text-emerald-200" : "border-rose-300/20 bg-rose-300/5 text-[#efa2ab]"}`}>{message.text}</p>}
          <button type="submit" disabled={busy} className="btn btn-gold h-11 w-full justify-center">{busy ? "Saving…" : "Save password"}</button>
        </form>
      </section>
    </div>
  </main>;
}

function PasswordField({ id, label, autoComplete, value, onChange, visible }: { id: string; label: string; autoComplete: string; value: string; onChange: (value: string) => void; visible: boolean }) {
  return <label htmlFor={id} className="block text-[12px] font-medium text-fg-muted">{label}<input id={id} name={id} className="input mt-1.5" type={visible ? "text" : "password"} autoComplete={autoComplete} required value={value} onChange={(event) => onChange(event.target.value)} /></label>;
}
