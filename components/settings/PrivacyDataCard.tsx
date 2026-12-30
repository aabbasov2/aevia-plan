"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Download, LoaderCircle, ShieldCheck, Trash2 } from "lucide-react";
import { PROJECTS } from "@/lib/projects";
import { useStore } from "@/lib/store";
import { createClient } from "@/lib/supabase/client";
import { deleteReauthMethod, deletedAccountPath, withDeleteTimeout, type DeleteReauthMethod } from "@/lib/account-delete-client";
import { analyticsConsent, clearAnalyticsOnDeletion, setAnalyticsConsent, withdrawAnalyticsConsent } from "@/lib/analytics";


type Notice = { kind: "success" | "error"; text: string };

export function PrivacyDataCard() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [reauthMethod, setReauthMethod] = useState<DeleteReauthMethod>("email-code");
  const [accountEmail, setAccountEmail] = useState("");
  const [password, setPassword] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [consent, setConsent] = useState<string | null>(null);
  const confirmationRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setConsent(analyticsConsent()); }, []);

  async function exportData() {
    if (exporting) return;
    setExporting(true);
    setNotice(null);
    try {
      const serverRes = await fetch("/api/account/export");
      if (serverRes.ok) {
        const payload = await serverRes.json();
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `aevia-data-export-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        const complete = (payload as { complete?: boolean }).complete === true;
        const missing = [...((payload as { unavailableTables?: string[] }).unavailableTables ?? []), ...((payload as { truncatedTables?: string[] }).truncatedTables ?? [])];
        setNotice({ kind: complete ? "success" : "error", text: complete ? "Your Aevia data export has downloaded as JSON." : `Export downloaded but INCOMPLETE — missing/truncated: ${missing.join(", ") || "see file notes"}. Contact privacy@aeviaplan.com for the rest.` });
        return;
      }
      if (serverRes.status !== 0 && serverRes.status < 500 && serverRes.status !== 404) {
        setNotice({ kind: "error", text: "Server export was refused (sign-in or rate limit). Sign in again and retry — no partial export was substituted." });
        return;
      }
      // Server unavailable (5xx/network): honest local snapshot fallback below.
      const supabase = createClient();
      const { data: { user } } = await supabase.auth.getUser();
      let displayName: string | null = null;
      if (user) {
        const { data } = await supabase.from("profiles").select("display_name").eq("id", user.id).maybeSingle();
        displayName = data?.display_name ?? null;
      }

      const state = useStore.getState();
      const projectKeys = new Set<string>([
        ...state.tasks.map((task) => task.project),
        ...state.commitments.map((commitment) => commitment.project),
        ...state.events.flatMap((event) => event.project ? [event.project] : []),
      ]);
      const payload = {
        format: "aevia-data-export",
        version: 1,
        complete: false,
        unavailableTables: ["server_export"],
        exportedAt: new Date().toISOString(),
        account: user ? { id: user.id, email: user.email ?? null, displayName } : null,
        // Projects are fixed categories in Aevia, not user-created records;
        // include the categories actually used so the export is self-describing.
        projects: [...projectKeys].map((key) => ({ key, label: PROJECTS[key as keyof typeof PROJECTS]?.label ?? key })),
        tasks: state.tasks,
        events: state.events,
        commitments: state.commitments,
        thoughts: state.capturedDistractions,
        capturedDistractions: state.capturedDistractions,
        inboxItems: state.inboxItems,
        assistantMessages: state.assistantMessages,
        focusSession: state.focusSession,
        focusHistory: state.focusHistory,
        preferences: {
          planner: state.plannerPreferences,
          todayBackground: state.todayBackground,
          focusArtifact: state.focusArtifact,
        },
        notes: [
          "Offline fallback: this export contains only the Aevia workspace data loaded on this device. Reconnect for the full server export.",
          "Passwords, Google OAuth tokens, and other credentials are never included.",
        ],
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `aevia-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice({ kind: "error", text: "Server export unavailable — downloaded a PARTIAL local snapshot from this device only. It is not your complete export; retry when the server is reachable or contact privacy@aeviaplan.com." });
    } catch {
      setNotice({ kind: "error", text: "We couldn’t prepare your export. Please try again." });
    } finally {
      setExporting(false);
    }
  }

  async function deleteAccountData(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (deleting || confirmation !== "DELETE") return;
    setDeleting(true);
    setNotice(null);
    let redirecting = false;
    try {
      const supabase = createClient();
      const { data: { user }, error: userError } = await withDeleteTimeout(supabase.auth.getUser(), 10_000);
      if (userError || !user) throw new Error("Your session has expired. Sign in again before deleting your data.");
      // Inline re-auth: never send the user away to sign out/in. A fresh
      // password or email-code sign-in updates the session's auth timestamp,
      // which the delete endpoint verifies server-side.
      if (!user.email) throw new Error("We couldn’t confirm your account email. Contact privacy@aeviaplan.com.");
      if (reauthMethod === "password") {
        const { error } = await withDeleteTimeout(supabase.auth.signInWithPassword({ email: user.email, password }), 15_000);
        if (error) throw new Error("That password didn’t match. Check it and try again — nothing was deleted.");
      } else {
        const { error } = await withDeleteTimeout(supabase.auth.verifyOtp({ email: user.email, token: emailCode.trim(), type: "email" }), 15_000);
        if (error) throw new Error("That code didn’t match. Check the latest code and try again — nothing was deleted.");
      }

      try { window.localStorage.setItem("aevia-deleting", "1"); } catch { /* ignore */ }
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 30_000);
      let res: Response;
      try {
        res = await fetch("/api/account/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmation: "DELETE" }), signal: controller.signal });
      } finally {
        window.clearTimeout(timeout);
      }
      const receipt = await res.json().catch(() => null);
      if (!res.ok) throw new Error(receipt?.error || "Deletion failed. Contact privacy@aeviaplan.com.");
      try {
        const keys = Object.keys(window.localStorage).filter((key) =>
          key === "aevia-plan-store" ||
          key.startsWith(`aevia-plan-store:${user.id}`) ||
          key.startsWith(`aevia-plan-store:legacy-backup:${user.id}`) ||
          key === `aevia-pending-sync:${user.id}` ||
          key === "aevia-deleting" ||
          (key === "aevia-last-synced-account" && window.localStorage.getItem(key) === user.id),
        );
        keys.forEach((key) => window.localStorage.removeItem(key));
      } catch { /* server-side deletion above is the source of truth */ }
      clearAnalyticsOnDeletion();
      // Auth identity is already gone; global sign-out can hang/fail on a
      // deleted user. Local sign-out only clears this browser, time-boxed.
      await withDeleteTimeout(supabase.auth.signOut({ scope: "local" }), 5_000).catch(() => undefined);
      redirecting = true;
      window.location.replace(deletedAccountPath(receipt?.googleConnected, receipt?.googleRevoked));
    } catch (error) {
      try { window.localStorage.removeItem("aevia-deleting"); } catch { /* ignore */ }
      const timedOut = error instanceof DOMException && error.name === "AbortError";
      setNotice({ kind: "error", text: timedOut ? "Deletion timed out. Refresh and check whether you are signed out; if not, try again or contact privacy@aeviaplan.com." : error instanceof Error ? error.message : "Deletion failed. Please try again or contact privacy@aeviaplan.com." });
    } finally {
      if (!redirecting) setDeleting(false);
    }
  }

  async function sendDeleteCode() {
    if (sendingCode || !accountEmail) return;
    setSendingCode(true); setNotice(null);
    try {
      const { error } = await createClient().auth.signInWithOtp({ email: accountEmail, options: { shouldCreateUser: false } });
      if (error) throw error;
      setCodeSent(true);
      setNotice({ kind: "success", text: `Confirmation code sent to ${accountEmail}.` });
    } catch {
      setNotice({ kind: "error", text: "We couldn’t send a code. Wait a minute and try again." });
    } finally { setSendingCode(false); }
  }

  const reauthReady = reauthMethod === "password" ? password.length > 0 : emailCode.trim().length >= 6;

  return (
    <section aria-labelledby="privacy-data-title" className="mt-7 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] p-5 sm:p-6">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--gold)]/15 text-gold"><ShieldCheck size={18} aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <h2 id="privacy-data-title" className="text-[16px] font-medium text-fg">Privacy &amp; your data</h2>
          <p className="mt-1 text-[12px] leading-5 text-fg-muted">Download a copy of your Aevia workspace, or permanently delete your Aevia data. See the <a href="/privacy" className="font-medium text-gold underline decoration-gold/40 underline-offset-2 hover:decoration-gold">Privacy Policy</a> for how data is handled.</p>
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <span className="text-[12px] text-fg-muted">Analytics: {consent ?? "not chosen"}</span>
        <button type="button" className="btn h-9 px-3" onClick={() => { withdrawAnalyticsConsent(); setConsent("denied"); setNotice({ kind: "success", text: "Analytics withdrawn. Nothing further will be sent." }); }}>Withdraw analytics consent</button>
        <button type="button" className="btn h-9 px-3" onClick={() => { setAnalyticsConsent("granted"); setConsent("granted"); }}>Allow analytics</button>
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" onClick={exportData} disabled={exporting || deleting} className="btn h-9 px-3" aria-busy={exporting}>
          {exporting ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Download size={13} aria-hidden="true" />}
          {exporting ? "Preparing…" : "Export my data (JSON)"}
        </button>
        {!confirmOpen && (
          <button
            type="button"
            disabled={deleting}
            className="btn h-9 border-rose-300/30 px-3 text-[#efa2ab] hover:border-rose-300/50"
            aria-expanded={false}
            aria-controls="delete-account-confirm"
            onClick={async () => {
              setConfirmOpen(true);
              const { data: { user } } = await createClient().auth.getUser();
              setAccountEmail(user?.email ?? "");
              setReauthMethod(deleteReauthMethod((user?.identities ?? []).map((identity) => identity.provider)));
              requestAnimationFrame(() => confirmationRef.current?.focus());
            }}
          >
            <Trash2 size={13} aria-hidden="true" />Delete my account
          </button>
        )}
      </div>

      {confirmOpen && (
        <form id="delete-account-confirm" onSubmit={deleteAccountData} aria-busy={deleting} className="mt-4 rounded-xl border border-rose-300/25 bg-rose-300/5 p-4">
          <h3 className="text-[14px] font-medium text-fg">Permanently delete your Aevia data?</h3>
          <p id="delete-account-description" className="mt-1.5 text-[12px] leading-5 text-fg-muted">
            This deletes your tasks, events, thoughts, assistant messages, preferences and profile from Aevia, disconnects Google Calendar, clears this device’s copy, and signs you out. It cannot be undone — export first if you want a copy.
            This also removes your sign-in identity. Backups and security logs may persist for a limited period (see Privacy Policy).
          </p>
          <label htmlFor="delete-account-confirmation" className="mt-4 block text-[12px] font-medium text-fg">
            Type DELETE to confirm
          </label>
          <input
            ref={confirmationRef}
            id="delete-account-confirmation"
            name="delete-confirmation"
            className="input mt-1.5"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-describedby="delete-account-description"
            aria-invalid={confirmation.length > 0 && confirmation !== "DELETE"}
            value={confirmation}
            onChange={(event) => setConfirmation(event.target.value)}
            placeholder="DELETE"
          />
          {reauthMethod === "password" ? (
            <>
              <label htmlFor="delete-account-password" className="mt-4 block text-[12px] font-medium text-fg">Confirm your password</label>
              <input id="delete-account-password" type="password" className="input mt-1.5" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Your password" />
              <button type="button" className="mt-2 text-[12px] font-medium text-gold underline decoration-gold/40 underline-offset-2" onClick={() => setReauthMethod("email-code")}>Use an email code instead</button>
            </>
          ) : (
            <>
              <label htmlFor="delete-account-code" className="mt-4 block text-[12px] font-medium text-fg">Confirm with an email code</label>
              <div className="mt-1.5 flex flex-wrap gap-2">
                <input id="delete-account-code" className="input min-w-40 flex-1" inputMode="numeric" autoComplete="one-time-code" value={emailCode} onChange={(event) => setEmailCode(event.target.value.replace(/\D/g, "").slice(0, 8))} placeholder="6-digit code" />
                <button type="button" disabled={sendingCode || !accountEmail} className="btn h-10 px-3" onClick={sendDeleteCode}>{sendingCode ? "Sending…" : codeSent ? "Resend code" : "Email me a code"}</button>
              </div>
            </>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="submit" disabled={deleting || confirmation !== "DELETE" || !reauthReady} className="btn h-9 border-rose-300/40 bg-rose-400/15 px-3 text-[#efa2ab] hover:border-rose-300/60" aria-busy={deleting}>
              {deleting ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
              {deleting ? "Deleting…" : "Permanently delete"}
            </button>
            <button type="button" disabled={deleting} className="btn h-9 px-3" onClick={() => { setConfirmOpen(false); setConfirmation(""); setPassword(""); setEmailCode(""); }}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {notice && (
        <p role={notice.kind === "error" ? "alert" : "status"} className={`mt-3 rounded-lg border px-3 py-2.5 text-[12px] ${notice.kind === "success" ? "border-emerald-300/20 bg-emerald-300/5 text-emerald-200" : "border-rose-300/20 bg-rose-300/5 text-[#efa2ab]"}`}>
          {notice.text}
        </p>
      )}
    </section>
  );
}
