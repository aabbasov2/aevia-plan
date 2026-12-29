"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { Download, LoaderCircle, ShieldCheck, Trash2 } from "lucide-react";
import { PROJECTS } from "@/lib/projects";
import { useStore } from "@/lib/store";
import { createClient } from "@/lib/supabase/client";
import { analyticsConsent, clearAnalyticsOnDeletion, setAnalyticsConsent, withdrawAnalyticsConsent } from "@/lib/analytics";


type Notice = { kind: "success" | "error"; text: string };

export function PrivacyDataCard() {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [exporting, setExporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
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
        setNotice({ kind: "success", text: "Your full Aevia data export has downloaded as JSON." });
        return;
      }
      // Offline / server unavailable: honest local snapshot fallback below.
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
        exportedAt: new Date().toISOString(),
        account: user ? { id: user.id, email: user.email ?? null, displayName } : null,
        // Projects are fixed categories in Aevia, not user-created records;
        // include the categories actually used so the export is self-describing.
        projects: [...projectKeys].map((key) => ({ key, label: PROJECTS[key as keyof typeof PROJECTS]?.label ?? key })),
        tasks: state.tasks,
        events: state.events,
        commitments: state.commitments,
        thoughts: [],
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
      setNotice({ kind: "success", text: "Your Aevia data export has downloaded as JSON." });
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
        setNotice({ kind: "success", text: "Your full Aevia data export has downloaded as JSON." });
        return;
      }
      // Offline / server unavailable: honest local snapshot fallback below.
      const supabase = createClient();
      const { data: { user }, error: userError } = await supabase.auth.getUser();
      if (userError || !user) throw new Error("Your session has expired. Sign in again before deleting your data.");

      try { window.localStorage.setItem("aevia-deleting", "1"); } catch { /* ignore */ }
      const res = await fetch("/api/account/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmation: "DELETE" }) });
      const receipt = await res.json().catch(() => null);
      if (!res.ok) { try { window.localStorage.removeItem("aevia-deleting"); } catch { /* ignore */ } throw new Error(receipt?.error || "Deletion failed. Contact privacy@aeviaplan.com."); }
      // Clear this device's copy so a pending sync cannot resurrect the
      // workspace, including legacy/pending-sync keys for this account.
      try {
        const keys = Object.keys(window.localStorage).filter((key) =>
          key === "aevia-plan-store" ||
          key.startsWith(`aevia-plan-store:${user.id}`) ||
          key.startsWith(`aevia-plan-store:legacy-backup:${user.id}`) ||
          key === `aevia-pending-sync:${user.id}` ||
          (key === "aevia-last-synced-account" && window.localStorage.getItem(key) === user.id),
        );
        keys.forEach((key) => window.localStorage.removeItem(key));
      } catch { /* server-side deletion above is the source of truth */ }

      // Server route deleted workspace + Google connection + Auth identity.
      clearAnalyticsOnDeletion();
      await supabase.auth.signOut();
      window.location.assign(`/signin?accountDataDeleted=1&googleRevoked=${receipt?.googleConnected && !receipt?.googleRevoked ? "0" : "1"}`);
    } catch (error) {
      setNotice({ kind: "error", text: error instanceof Error ? error.message : "Deletion failed. Please try again or contact privacy@aeviaplan.com." });
      setDeleting(false);
    }
  }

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
            onClick={() => { setConfirmOpen(true); requestAnimationFrame(() => confirmationRef.current?.focus()); }}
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
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="submit" disabled={deleting || confirmation !== "DELETE"} className="btn h-9 border-rose-300/40 bg-rose-400/15 px-3 text-[#efa2ab] hover:border-rose-300/60" aria-busy={deleting}>
              {deleting ? <LoaderCircle size={13} className="animate-spin" aria-hidden="true" /> : <Trash2 size={13} aria-hidden="true" />}
              {deleting ? "Deleting…" : "Permanently delete"}
            </button>
            <button type="button" disabled={deleting} className="btn h-9 px-3" onClick={() => { setConfirmOpen(false); setConfirmation(""); }}>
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
