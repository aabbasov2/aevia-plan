"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarSync, LoaderCircle } from "lucide-react";
import { getStoreAccountScope, useStore } from "@/lib/store";
import { workspaceLoadedFor } from "@/lib/account-scope";
import { createClient } from "@/lib/supabase/client";
import {
  googleSyncRegistryKey,
  legacyGoogleSyncRegistryKey,
  mergeSyncResult,
  parseSyncRegistry,
  selectSyncPayload,
  serializeSyncRegistry,
  tombstoneCandidates,
  type PullAction,
  type SyncRegistry,
} from "@/lib/calendar-sync";

type SyncStatus = { configured: boolean; connected: boolean; email?: string | null };

// Deletion tombstones + last-synced snapshot, keyed by Aevia user AND
// Google account (QA P1 #1): keying by Google email alone let account
// B's first sync snapshot-diff account A's snapshot against B's
// workspace and delete A's events from Google. The store's
// deletedGoogleEventIds (persisted locally and in the cloud workspace,
// written by every event-removal path) is unioned in at sync time; this
// registry remains the snapshot-diff backstop. The registry is cleared
// on disconnect so disconnect-removed events are never mistaken for
// user deletions. The pre-fix email-only key is deleted unread — its
// owner is unprovable on a shared browser.
function readRegistry(aeviaUserId: string, email: string): SyncRegistry {
  const key = googleSyncRegistryKey(aeviaUserId, email);
  if (!key) return { snapshotGoogleIds: [], tombstones: [] };
  try {
    window.localStorage.removeItem(legacyGoogleSyncRegistryKey(email));
    return parseSyncRegistry(window.localStorage.getItem(key));
  } catch {
    return { snapshotGoogleIds: [], tombstones: [] };
  }
}

function writeRegistry(aeviaUserId: string, email: string, registry: SyncRegistry) {
  const key = googleSyncRegistryKey(aeviaUserId, email);
  if (!key) return;
  try {
    window.localStorage.setItem(key, serializeSyncRegistry(registry));
  } catch { /* storage unavailable; tombstones retry via snapshot diff */ }
}

/** Aevia user id owning the in-memory workspace, or "" when unknown. */
async function currentAeviaUserId(): Promise<string> {
  const scoped = getStoreAccountScope();
  if (scoped) return scoped;
  try {
    const { data } = await createClient().auth.getSession();
    return data.session?.user.id ?? "";
  } catch {
    return "";
  }
}

export function GoogleCalendarSyncControl() {
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const statusRef = useRef<SyncStatus | null>(null);
  statusRef.current = status;

  useEffect(() => {
    let active = true;
    fetch("/api/google-calendar/status", { cache: "no-store" })
      .then((response) => response.ok ? response.json() as Promise<SyncStatus> : null)
      .then((result) => { if (active && result) setStatus(result); })
      .catch(() => undefined);
    return () => { active = false; };
  }, []);

  // Capture deletions of Google-linked events while mounted so they
  // propagate to Google instead of resurrecting on the next pull.
  // Owner-bound: if the store's account scope changed since the last
  // write (workspace replacement on account switch), the removed events
  // belong to the previous account — never tombstone them under the new
  // account's registry (QA P1 #1).
  const captureScopeRef = useRef(getStoreAccountScope());
  useEffect(() => useStore.subscribe((state, previous) => {
    const scope = getStoreAccountScope();
    const scopeChanged = scope !== captureScopeRef.current;
    captureScopeRef.current = scope;
    if (scopeChanged || !scope) return;
    const email = statusRef.current?.connected ? statusRef.current.email : null;
    if (!email || state.events === previous.events) return;
    const presentIds = new Set(state.events.map((event) => event.id));
    const presentGoogleIds = new Set(state.events.map((event) => event.googleEventId).filter(Boolean) as string[]);
    const removedGoogleIds = previous.events
      .filter((event) => event.googleEventId && !presentIds.has(event.id) && !presentGoogleIds.has(event.googleEventId))
      .filter((event) => !event.googleAccountEmail || event.googleAccountEmail.toLowerCase() === email.toLowerCase())
      .map((event) => event.googleEventId!);
    if (!removedGoogleIds.length) return;
    const registry = readRegistry(scope, email);
    writeRegistry(scope, email, { ...registry, tombstones: [...registry.tombstones, ...removedGoogleIds] });
  }), []);

  async function synchronize() {
    if (busy) return;
    // Refetch status: connecting in Settings/another tab must not leave
    // this button routing to re-consent or claiming setup is incomplete.
    let current = status;
    try {
      const response = await fetch("/api/google-calendar/status", { cache: "no-store" });
      if (response.ok) {
        current = await response.json() as SyncStatus;
        setStatus(current);
      }
    } catch { /* fall through with last known status */ }
    if (!current?.configured) {
      setMessage("Google Calendar setup is incomplete. Check Account settings.");
      return;
    }
    if (!current.connected || !current.email) {
      window.location.assign("/api/google-calendar/connect");
      return;
    }
    const accountEmail = current.email;
    const aeviaUserId = await currentAeviaUserId();
    if (!aeviaUserId) {
      setMessage("Sign in again before syncing Google Calendar.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const allEvents = useStore.getState().events;
      const payload = selectSyncPayload(allEvents, { accountEmail });
      const registry = readRegistry(aeviaUserId, accountEmail);
      // Snapshot diff backstop for deletions made while unmounted. The
      // guard distinguishes "loaded and intentionally empty" from
      // half-hydrated: CloudSyncProvider marks the workspace loaded for
      // this owner once a workspace has actually been applied, so a
      // delete-all/delete-last diffs the whole snapshot (no
      // resurrection, QA P1 #6) while a store that has not finished
      // loading never diffs at all (no mass-delete from a stale empty
      // state). Store+cloud tombstones from every removal path remain
      // the primary mechanism; this is only the backstop.
      const storeLoaded = allEvents.length > 0 || workspaceLoadedFor(aeviaUserId);
      const diffTombstones = storeLoaded
        ? tombstoneCandidates(registry.snapshotGoogleIds, allEvents)
        : [];
      const presentGoogleIds = new Set(allEvents.map((event) => event.googleEventId).filter(Boolean) as string[]);
      const deletedGoogleEventIds = [...new Set([
        ...registry.tombstones,
        ...diffTombstones,
        ...useStore.getState().deletedGoogleEventIds,
      ])].filter((id) => !presentGoogleIds.has(id));

      const response = await fetch("/api/google-calendar/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ events: payload.events, deletedGoogleEventIds }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        if (response.status === 401 && String(data?.error).includes("Reconnect")) setStatus((value) => value ? { ...value, connected: false } : value);
        throw new Error(data?.error || "Google Calendar sync failed.");
      }

      if (getStoreAccountScope() && getStoreAccountScope() !== aeviaUserId) {
        // Account switched mid-sync: never merge one account's Google
        // result into another account's workspace.
        setMessage("Account changed during sync — nothing was applied. Sync again.");
        return;
      }
      const merged = mergeSyncResult(
        useStore.getState().events,
        payload.events,
        {
          pull: (data.events ?? []) as PullAction[],
          linked: data.linked ?? [],
          accountEmail: data.accountEmail ?? accountEmail,
        },
        () => crypto.randomUUID(),
      );
      useStore.setState({ events: merged.events });

      const confirmed = new Set<string>(data.confirmedTombstones ?? []);
      useStore.getState().clearDeletedGoogleEventIds([...confirmed]);
      writeRegistry(aeviaUserId, accountEmail, {
        snapshotGoogleIds: merged.events
          .filter((event) => event.googleEventId && (!event.googleAccountEmail || event.googleAccountEmail.toLowerCase() === accountEmail.toLowerCase()))
          .map((event) => event.googleEventId!),
        tombstones: deletedGoogleEventIds.filter((id) => !confirmed.has(id)),
      });

      const parts = [`Calendar synced. ${merged.imported} new, ${merged.updated} updated, ${merged.cancelledCount} cancelled.`];
      if (merged.keptLocalEdits) parts.push(`${merged.keptLocalEdits} edit(s) made during sync kept for next sync.`);
      if (data.conflicts?.length) parts.push(`${data.conflicts.length} conflict(s): Google version kept (${data.conflicts.map((c: { title: string }) => c.title).slice(0, 3).join(", ")}).`);
      if (data.failures?.length) parts.push(`${data.failures.length} event(s) failed to push and will retry next sync.`);
      if (data.deferred) parts.push(`${data.deferred} change(s) deferred; sync again to continue.`);
      if (payload.deferred) parts.push(`${payload.deferred} far-out event(s) beyond this sync's window.`);
      if (payload.accountMismatch) parts.push(`${payload.accountMismatch} event(s) from another Google account left local-only.`);
      const skippedCount = (data.skipped?.length ?? 0);
      if (skippedCount) parts.push(`${skippedCount} event(s) skipped (invalid or duplicate).`);
      if (data.pullTruncated) parts.push("Google returned more events than one sync can read; some far-out events were not imported.");
      setMessage(parts.join(" "));
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Google Calendar sync failed.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="relative">
    <button type="button" className="btn h-9 px-3" onClick={synchronize} disabled={busy} title={status?.connected ? `Sync Google Calendar${status.email ? ` (${status.email})` : ""}` : "Connect Google Calendar"}>
      {busy ? <LoaderCircle size={13} className="animate-spin" /> : <CalendarSync size={13} />}
      {busy ? "Syncing…" : status?.connected ? "Sync Google" : "Google Calendar"}
    </button>
    {message && <p role="status" className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 text-[11px] leading-4 text-fg-muted shadow-xl">{message}</p>}
  </div>;
}
