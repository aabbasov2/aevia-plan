// Pure Google Calendar sync planning/merging logic.
//
// This module is deliberately free of Next/Supabase imports so the sync
// decisions can be unit-tested without live Google calls (see
// lib/ics-import.test.mts, which is the registered test file for this lane).
// The server route (app/api/google-calendar/sync/route.ts) pulls first,
// asks planGoogleSync() what to do, then executes only the planned pushes.
// The client (GoogleCalendarSyncControl) selects a windowed payload with
// selectSyncPayload() and applies the result with mergeSyncResult().
//
// Conflict policy (documented, surfaced to the user, never silent):
// - Only locally-dirty events are pushed. "Dirty" means the hash of the
//   synced fields differs from googleSyncedHash, the snapshot hash stored
//   at the last successful sync of that event.
// - If Google changed since the last sync and Aevia did not, Google wins
//   (pull). This is the fix for Google-side edits being reverted.
// - If both changed, Google wins and the event is reported as a conflict.
// - Deletion in Google wins over a local edit (reported as a conflict);
//   a deleted remote event is never recreated unless the user explicitly
//   restores/edits it locally after seeing it cancelled.
// - Legacy events with no stored hash: the old sync pushed every event on
//   every sync, so the remote copy reflects the last sync. Any difference
//   is therefore treated as a Google-side change (Google wins, reported).

export type SyncEventInput = {
  id: string;
  googleEventId?: string;
  /** Google account the link belongs to; a different account never inherits it. */
  googleAccountEmail?: string;
  /** Hash of synced fields at last successful sync (dirty detection). */
  googleSyncedHash?: string;
  googleUpdatedAt?: string;
  title: string;
  start: string;
  durationMinutes: number;
  kind: "meeting" | "focus" | "personal" | "task" | "lunch";
  cancelled?: boolean;
  allDay?: boolean;
  /** Date-only all-day convention: YYYY-MM-DD, no instant, no timezone shift. */
  allDayDate?: string;
  availability?: "busy" | "free";
  responseStatus?: "accepted" | "tentative" | "declined";
};

export type RemoteSyncEvent = {
  googleEventId: string;
  /** extendedProperties.private.aeviaEventId written by Aevia on push. */
  aeviaEventId?: string;
  title: string;
  start: string;
  durationMinutes: number;
  allDay: boolean;
  allDayDate?: string;
  cancelled: boolean;
  updated?: string;
  availability?: "busy" | "free";
  responseStatus?: "accepted" | "tentative" | "declined";
  recurringEventId?: string;
  /** Remote private extended properties, preserved (merged) on PATCH. */
  privateProperties?: Record<string, string>;
};

export type SyncSkip = { id: string; reason: string };
export type SyncConflict = { id: string; title: string; reason: string };

export type PullAction = {
  googleEventId: string;
  localId?: string;
  title: string;
  start: string;
  durationMinutes: number;
  allDay: boolean;
  allDayDate?: string;
  cancelled: boolean;
  availability?: "busy" | "free";
  responseStatus?: "accepted" | "tentative" | "declined";
  recurringEventId?: string;
  googleSyncedHash: string;
  googleUpdatedAt?: string;
};

export type SyncPlan = {
  pushCreate: SyncEventInput[];
  pushUpdate: Array<{ local: SyncEventInput; remote: RemoteSyncEvent }>;
  /** Stamp-only link updates (adopted orphans and clean no-ops). */
  stamps: Array<{ aeviaEventId: string; googleEventId: string; googleSyncedHash: string; googleUpdatedAt?: string }>;
  pull: PullAction[];
  /** Google event ids the user deleted locally; delete them in Google. */
  tombstoneDeletes: string[];
  conflicts: SyncConflict[];
  skipped: SyncSkip[];
  /** Dirty pushes beyond the per-sync budget; sync again to continue. */
  deferredPush: SyncEventInput[];
};

export const SYNC_WINDOW_PAST_DAYS = 30;
export const SYNC_WINDOW_FUTURE_DAYS = 365;
export const SYNC_PAYLOAD_LIMIT = 2500;
export const SYNC_PUSH_BUDGET = 300;
export const MAX_SYNC_DURATION_MINUTES = 7 * 24 * 60;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateOnly(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_ONLY.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  return check.getUTCFullYear() === year && check.getUTCMonth() === month - 1 && check.getUTCDate() === day;
}

export function addDaysToDateOnly(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function localDateOnly(instant: Date): string {
  return `${instant.getFullYear()}-${String(instant.getMonth() + 1).padStart(2, "0")}-${String(instant.getDate()).padStart(2, "0")}`;
}

/**
 * Resolve the all-day date for an event. Prefers the stored date-only
 * convention. Legacy events only have an instant: ICS imports stored local
 * midnight and Google pulls stored UTC midnight, so the *local* calendar
 * date of the instant is the intended day in the user's timezone (east of
 * UTC this is what fixes the one-day-early push; a legacy Google pull viewed
 * west of UTC self-heals on the next pull, which carries allDayDate).
 */
export function allDayDateOf(event: { allDay?: boolean; allDayDate?: string; start: string }): string | null {
  if (isValidDateOnly(event.allDayDate)) return event.allDayDate;
  const start = new Date(event.start);
  if (!Number.isFinite(start.getTime())) return null;
  return localDateOnly(start);
}

export function allDayDaysOf(durationMinutes: number): number {
  if (!Number.isFinite(durationMinutes)) return 1;
  return Math.max(1, Math.min(7, Math.round(durationMinutes / 1440)));
}

type Normalized = {
  title: string;
  startKey: string;
  durationMinutes: number;
  cancelled: boolean;
  allDay: boolean;
  availability: "busy" | "free";
  responseStatus: string;
};

export function normalizeSyncFields(event: {
  title: string;
  start: string;
  durationMinutes: number;
  cancelled?: boolean;
  allDay?: boolean;
  allDayDate?: string;
  availability?: "busy" | "free";
  responseStatus?: "accepted" | "tentative" | "declined";
}): Normalized {
  const title = (event.title ?? "").trim().slice(0, 300) || "Untitled event";
  const availability = event.availability === "free" ? "free" : "busy";
  if (event.allDay) {
    const date = allDayDateOf(event) ?? "1970-01-01";
    const days = allDayDaysOf(event.durationMinutes);
    return { title, startKey: `date:${date}`, durationMinutes: days * 1440, cancelled: Boolean(event.cancelled), allDay: true, availability, responseStatus: event.responseStatus ?? "" };
  }
  const startMs = new Date(event.start).getTime();
  const duration = Number.isFinite(event.durationMinutes)
    ? Math.max(1, Math.min(MAX_SYNC_DURATION_MINUTES, Math.round(event.durationMinutes)))
    : 60;
  return {
    title,
    startKey: Number.isFinite(startMs) ? new Date(startMs).toISOString() : "invalid",
    durationMinutes: duration,
    cancelled: Boolean(event.cancelled),
    allDay: false,
    availability,
    responseStatus: event.responseStatus ?? "",
  };
}

function fnv1a(text: string, seed: number): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** Stable hash of the fields that sync to/from Google. */
export function syncHash(event: Parameters<typeof normalizeSyncFields>[0]): string {
  const normalized = normalizeSyncFields(event);
  const text = JSON.stringify(normalized);
  return `${fnv1a(text, 0x811c9dc5).toString(16).padStart(8, "0")}${fnv1a(text, 0x9e3779b9).toString(16).padStart(8, "0")}`;
}

export function isLocallyDirty(event: SyncEventInput): boolean {
  if (!event.googleEventId) return true;
  if (!event.googleSyncedHash) return false; // legacy: unknown, see policy above
  return syncHash(event) !== event.googleSyncedHash;
}

/**
 * Deterministic Google event id for an Aevia event (Google ids are
 * [a-v0-9], 5-1024 chars). Re-creating after a partial-sync failure hits a
 * 409 on the same id instead of duplicating, and the route adopts it.
 */
export function deterministicGoogleEventId(aeviaEventId: string): string {
  const alphabet = "abcdefghijklmnopqrstuv0123456789"; // 32 chars, all in [a-v0-9]
  let out = "aevia";
  let state = fnv1a(aeviaEventId, 0x811c9dc5);
  for (let i = 0; i < 27; i += 1) {
    state = (Math.imul(state ^ (state >>> 13), 0x5bd1e995) + i + aeviaEventId.charCodeAt(i % aeviaEventId.length)) >>> 0;
    out += alphabet[state % 32];
  }
  return out;
}

/** Google API start/end body. All-day dates come from the date-only field. */
export function googleEventTime(event: SyncEventInput) {
  if (event.allDay) {
    const firstDate = allDayDateOf(event) ?? new Date().toISOString().slice(0, 10);
    const days = allDayDaysOf(event.durationMinutes);
    return { start: { date: firstDate }, end: { date: addDaysToDateOnly(firstDate, days) } };
  }
  const start = new Date(event.start);
  const duration = normalizeSyncFields(event).durationMinutes;
  return {
    start: { dateTime: start.toISOString() },
    end: { dateTime: new Date(start.getTime() + duration * 60_000).toISOString() },
  };
}

const KINDS = ["meeting", "focus", "personal", "task", "lunch"];

/**
 * Per-event validation: one poison event is skipped and reported, it never
 * rejects the whole batch (the old all-or-nothing 400 bricked sync forever
 * once a >24h or >300-char event existed).
 */
export function partitionValidSyncEvents(value: unknown): { valid: SyncEventInput[]; skipped: SyncSkip[] } {
  if (!Array.isArray(value)) return { valid: [], skipped: [{ id: "", reason: "payload-not-array" }] };
  const valid: SyncEventInput[] = [];
  const skipped: SyncSkip[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") { skipped.push({ id: "", reason: "not-an-object" }); continue; }
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    const bad = (reason: string) => skipped.push({ id, reason });
    if (!id || id.length > 100) { bad("invalid-id"); continue; }
    if (typeof item.title !== "string" || !item.title.trim()) { bad("invalid-title"); continue; }
    if (typeof item.start !== "string" || !Number.isFinite(Date.parse(item.start))) { bad("invalid-start"); continue; }
    if (typeof item.durationMinutes !== "number" || !Number.isFinite(item.durationMinutes) || item.durationMinutes < 1) { bad("invalid-duration"); continue; }
    if (!KINDS.includes(String(item.kind))) { bad("invalid-kind"); continue; }
    if (item.googleEventId !== undefined && (typeof item.googleEventId !== "string" || !item.googleEventId || item.googleEventId.length > 1024)) { bad("invalid-google-id"); continue; }
    if (item.cancelled !== undefined && typeof item.cancelled !== "boolean") { bad("invalid-cancelled"); continue; }
    if (item.allDay !== undefined && typeof item.allDay !== "boolean") { bad("invalid-all-day"); continue; }
    if (item.allDayDate !== undefined && !isValidDateOnly(item.allDayDate)) { bad("invalid-all-day-date"); continue; }
    if (item.googleSyncedHash !== undefined && (typeof item.googleSyncedHash !== "string" || item.googleSyncedHash.length > 64)) { bad("invalid-sync-hash"); continue; }
    if (item.googleAccountEmail !== undefined && (typeof item.googleAccountEmail !== "string" || item.googleAccountEmail.length > 320)) { bad("invalid-account"); continue; }
    valid.push({
      id,
      googleEventId: item.googleEventId as string | undefined,
      googleAccountEmail: item.googleAccountEmail as string | undefined,
      googleSyncedHash: item.googleSyncedHash as string | undefined,
      googleUpdatedAt: typeof item.googleUpdatedAt === "string" ? item.googleUpdatedAt : undefined,
      title: item.title,
      start: item.start,
      durationMinutes: item.durationMinutes,
      kind: item.kind as SyncEventInput["kind"],
      cancelled: item.cancelled as boolean | undefined,
      allDay: item.allDay as boolean | undefined,
      allDayDate: item.allDayDate as string | undefined,
      availability: item.availability === "free" ? "free" : item.availability === "busy" ? "busy" : undefined,
      responseStatus: ["accepted", "tentative", "declined"].includes(String(item.responseStatus))
        ? item.responseStatus as SyncEventInput["responseStatus"] : undefined,
    });
  }
  return { valid, skipped };
}

function eventWindowMs(event: SyncEventInput): { startMs: number; endMs: number } {
  if (event.allDay) {
    const date = allDayDateOf(event);
    const startMs = date ? new Date(`${date}T00:00:00`).getTime() : new Date(event.start).getTime();
    return { startMs, endMs: startMs + allDayDaysOf(event.durationMinutes) * 86_400_000 };
  }
  const startMs = new Date(event.start).getTime();
  return { startMs, endMs: startMs + Math.min(MAX_SYNC_DURATION_MINUTES, Math.max(1, event.durationMinutes)) * 60_000 };
}

/**
 * Client payload selection: windowed to the pull window so a lifetime of
 * history cannot brick sync, prunes clean past/cancelled events, dedupes,
 * fills the all-day date in the browser timezone, and never sends events
 * linked to a different Google account (account-switch copy prevention).
 */
export function selectSyncPayload(
  events: SyncEventInput[],
  options: { now?: Date; accountEmail?: string | null; limit?: number } = {},
): { events: SyncEventInput[]; deferred: number; pruned: number; accountMismatch: number; duplicates: number } {
  const now = options.now ?? new Date();
  const windowStart = now.getTime() - SYNC_WINDOW_PAST_DAYS * 86_400_000;
  const windowEnd = now.getTime() + SYNC_WINDOW_FUTURE_DAYS * 86_400_000;
  const limit = options.limit ?? SYNC_PAYLOAD_LIMIT;
  let pruned = 0;
  let accountMismatch = 0;
  let duplicates = 0;
  const seenIds = new Set<string>();
  const seenGoogleIds = new Set<string>();
  const kept: SyncEventInput[] = [];
  for (const event of events) {
    if (seenIds.has(event.id)) { duplicates += 1; continue; }
    seenIds.add(event.id);
    if (event.googleEventId) {
      if (seenGoogleIds.has(event.googleEventId)) { duplicates += 1; continue; }
      seenGoogleIds.add(event.googleEventId);
    }
    if (event.googleAccountEmail && options.accountEmail &&
        event.googleAccountEmail.toLowerCase() !== options.accountEmail.toLowerCase()) {
      accountMismatch += 1;
      continue;
    }
    const { startMs, endMs } = eventWindowMs(event);
    if (!Number.isFinite(startMs)) { pruned += 1; continue; }
    const inWindow = endMs >= windowStart && startMs <= windowEnd;
    // A dirty cancellation just outside the window still propagates once;
    // after that the stored hash makes it clean and it is pruned for good.
    const dirtyCancellation = Boolean(event.googleEventId && event.cancelled && isLocallyDirty(event) &&
      startMs >= now.getTime() - 365 * 86_400_000);
    if (!inWindow && !dirtyCancellation) { pruned += 1; continue; }
    if (event.cancelled && event.googleEventId && !isLocallyDirty(event) && endMs < now.getTime()) { pruned += 1; continue; }
    kept.push(event.allDay && !event.allDayDate
      ? { ...event, allDayDate: allDayDateOf(event) ?? undefined }
      : event);
  }
  kept.sort((a, b) => Math.abs(eventWindowMs(a).startMs - now.getTime()) - Math.abs(eventWindowMs(b).startMs - now.getTime()));
  const deferred = Math.max(0, kept.length - limit);
  return { events: kept.slice(0, limit), deferred, pruned, accountMismatch, duplicates };
}

function pullAction(remote: RemoteSyncEvent, localId?: string): PullAction {
  return {
    googleEventId: remote.googleEventId,
    localId,
    title: remote.title,
    start: remote.start,
    durationMinutes: remote.durationMinutes,
    allDay: remote.allDay,
    allDayDate: remote.allDayDate,
    cancelled: remote.cancelled,
    availability: remote.availability,
    responseStatus: remote.responseStatus,
    recurringEventId: remote.recurringEventId,
    googleSyncedHash: syncHash(remote),
    googleUpdatedAt: remote.updated,
  };
}

export function planGoogleSync(
  localEvents: SyncEventInput[],
  remoteEvents: RemoteSyncEvent[],
  options: {
    accountEmail: string;
    tombstoneGoogleIds?: Iterable<string>;
    /** False when the pull was truncated: absence must not imply deletion. */
    pullComplete?: boolean;
    now?: Date;
    maxPushOps?: number;
  },
): SyncPlan {
  const now = options.now ?? new Date();
  const windowStart = now.getTime() - SYNC_WINDOW_PAST_DAYS * 86_400_000;
  const windowEnd = now.getTime() + SYNC_WINDOW_FUTURE_DAYS * 86_400_000;
  const plan: SyncPlan = {
    pushCreate: [], pushUpdate: [], stamps: [], pull: [],
    tombstoneDeletes: [], conflicts: [], skipped: [], deferredPush: [],
  };

  const remoteByGoogleId = new Map<string, RemoteSyncEvent>();
  const remoteByAeviaId = new Map<string, RemoteSyncEvent>();
  for (const remote of remoteEvents) {
    if (!remote.googleEventId || remoteByGoogleId.has(remote.googleEventId)) continue;
    remoteByGoogleId.set(remote.googleEventId, remote);
    if (remote.aeviaEventId && !remoteByAeviaId.has(remote.aeviaEventId)) {
      remoteByAeviaId.set(remote.aeviaEventId, remote);
    }
  }

  const localGoogleIds = new Set(localEvents.map((e) => e.googleEventId).filter(Boolean) as string[]);
  const tombstones = new Set([...(options.tombstoneGoogleIds ?? [])].filter((id) => id && !localGoogleIds.has(id)));
  for (const googleId of tombstones) plan.tombstoneDeletes.push(googleId);

  const handledRemote = new Set<string>();
  const seenLocalIds = new Set<string>();
  const seenLocalGoogleIds = new Set<string>();

  for (const local of localEvents) {
    if (seenLocalIds.has(local.id)) { plan.skipped.push({ id: local.id, reason: "duplicate-local-id" }); continue; }
    seenLocalIds.add(local.id);
    if (local.googleEventId) {
      if (seenLocalGoogleIds.has(local.googleEventId)) {
        plan.skipped.push({ id: local.id, reason: "duplicate-google-id" });
        continue;
      }
      seenLocalGoogleIds.add(local.googleEventId);
    }
    if (local.googleAccountEmail &&
        local.googleAccountEmail.toLowerCase() !== options.accountEmail.toLowerCase()) {
      // Linked to another Google account: never copy it into this one.
      plan.skipped.push({ id: local.id, reason: "account-mismatch" });
      if (local.googleEventId) handledRemote.add(local.googleEventId);
      continue;
    }

    const remote = (local.googleEventId ? remoteByGoogleId.get(local.googleEventId) : undefined) ??
      remoteByAeviaId.get(local.id);

    if (!remote) {
      if (!local.googleEventId) {
        if (local.cancelled) continue; // never create a cancelled event
        const { endMs } = eventWindowMs(local);
        if (endMs < windowStart) { plan.skipped.push({ id: local.id, reason: "past-unlinked" }); continue; }
        plan.pushCreate.push(local);
        continue;
      }
      // Linked but absent from a complete pull inside the window: deleted
      // in Google. Mark cancelled locally; never recreate it.
      const { startMs, endMs } = eventWindowMs(local);
      const inWindow = endMs >= windowStart && startMs <= windowEnd;
      if (local.cancelled) {
        // Cancelled locally and absent remotely: deletion already effective
        // in Google. Stamp it clean so it prunes instead of retrying forever.
        // ONLY on a complete pull: on a truncated pull absence proves
        // nothing — stamping clean would prune the local cancellation and
        // the still-live remote event would be re-imported (resurrected)
        // by the next complete pull (wave-2 QA ICS/GCal cluster). Leave it
        // dirty; the next complete sync settles it.
        if (isLocallyDirty(local) && options.pullComplete !== false) {
          plan.pull.push({
            googleEventId: local.googleEventId, localId: local.id, title: local.title,
            start: local.start, durationMinutes: local.durationMinutes,
            allDay: Boolean(local.allDay), allDayDate: local.allDayDate, cancelled: true,
            googleSyncedHash: syncHash(local), googleUpdatedAt: local.googleUpdatedAt,
          });
        }
        continue;
      }
      if (!inWindow || options.pullComplete === false) continue;
      if (local.cancelled && !isLocallyDirty(local)) continue;
      if (isLocallyDirty(local)) {
        plan.conflicts.push({ id: local.id, title: local.title, reason: "deleted-in-google-over-local-edit" });
      }
      plan.pull.push({
        googleEventId: local.googleEventId,
        localId: local.id,
        title: local.title,
        start: local.start,
        durationMinutes: local.durationMinutes,
        allDay: Boolean(local.allDay),
        allDayDate: local.allDayDate,
        cancelled: true,
        googleSyncedHash: syncHash({ ...local, cancelled: true }),
        googleUpdatedAt: local.googleUpdatedAt,
      });
      continue;
    }

    handledRemote.add(remote.googleEventId);
    const localHash = syncHash(local);
    const remoteHash = syncHash(remote);
    const baseline = local.googleSyncedHash;
    const localDirty = baseline ? localHash !== baseline : false;
    const remoteChanged = baseline ? remoteHash !== baseline : localHash !== remoteHash;
    const adopted = !local.googleEventId;

    if (remote.cancelled) {
      if (local.cancelled && !localDirty) {
        plan.stamps.push({ aeviaEventId: local.id, googleEventId: remote.googleEventId, googleSyncedHash: remoteHash, googleUpdatedAt: remote.updated });
      } else {
        if (localDirty && !local.cancelled) {
          plan.conflicts.push({ id: local.id, title: local.title, reason: "cancelled-in-google-over-local-edit" });
        }
        // Only the cancelled flag is trustworthy here. A cancelled Google
        // event may carry no start/summary at all (recurring instances keep
        // it in originalStartTime, which the route does not read), and the
        // route's placeholder — start = now, title "Untitled event" — must
        // never overwrite the local copy's real title/start/duration
        // (wave-2 QA ICS/GCal cluster). Preserve the local fields, flip
        // cancelled, and stamp the hash of that merged state so the event
        // lands clean instead of pushing a phantom update next sync.
        plan.pull.push({
          googleEventId: remote.googleEventId,
          localId: local.id,
          title: local.title,
          start: local.start,
          durationMinutes: local.durationMinutes,
          allDay: Boolean(local.allDay),
          allDayDate: local.allDayDate,
          cancelled: true,
          availability: local.availability,
          responseStatus: local.responseStatus,
          recurringEventId: remote.recurringEventId,
          googleSyncedHash: syncHash({ ...local, cancelled: true }),
          googleUpdatedAt: remote.updated,
        });
      }
      continue;
    }

    if (adopted && localHash !== remoteHash) {
      // Orphan from a partial sync (incl. locally cancelled since): the
      // Aevia copy is the origin, so it wins over the orphaned remote.
      plan.conflicts.push({ id: local.id, title: local.title, reason: "adopted-orphan-local-wins" });
      plan.pushUpdate.push({ local, remote });
    } else if (!baseline && local.cancelled && !remote.cancelled) {
      // Legacy event cancelled in Aevia since the last (push-everything)
      // sync: deletion wins, do not resurrect it from Google.
      plan.pushUpdate.push({ local, remote });
    } else if (!localDirty && !remoteChanged) {
      // Clean both sides: no PATCH (this also stops recurring-instance
      // detachment and the 2-requests-per-event-every-sync blowup).
      plan.stamps.push({ aeviaEventId: local.id, googleEventId: remote.googleEventId, googleSyncedHash: remoteHash, googleUpdatedAt: remote.updated });
    } else if (localDirty && !remoteChanged) {
      plan.pushUpdate.push({ local, remote });
    } else if (!localDirty && remoteChanged) {
      if (!baseline) plan.conflicts.push({ id: local.id, title: local.title, reason: "google-edit-applied-legacy" });
      plan.pull.push(pullAction(remote, local.id));
    } else {
      plan.conflicts.push({ id: local.id, title: local.title, reason: "both-changed-google-wins" });
      plan.pull.push(pullAction(remote, local.id));
    }
  }

  for (const remote of remoteByGoogleId.values()) {
    if (handledRemote.has(remote.googleEventId)) continue;
    if (tombstones.has(remote.googleEventId)) continue; // deleted locally, delete in Google
    if (remote.cancelled) continue; // unknown cancelled remote: nothing to import
    plan.pull.push(pullAction(remote));
  }

  const budget = options.maxPushOps ?? SYNC_PUSH_BUDGET;
  const pushOps = plan.pushCreate.length + plan.pushUpdate.length;
  if (pushOps > budget) {
    const byStart = (a: SyncEventInput, b: SyncEventInput) =>
      Math.abs(eventWindowMs(a).startMs - now.getTime()) - Math.abs(eventWindowMs(b).startMs - now.getTime());
    plan.pushCreate.sort(byStart);
    plan.pushUpdate.sort((a, b) => byStart(a.local, b.local));
    // Cancellation updates outrank creates: a deferred cancellation leaves
    // a deleted event live in Google (and re-importable) for another sync
    // cycle, while a deferred create is merely late (wave-2 QA ICS/GCal
    // cluster). Order inside the budget: cancellations, creates, updates.
    const cancellationUpdates = plan.pushUpdate.filter((entry) => entry.local.cancelled);
    const otherUpdates = plan.pushUpdate.filter((entry) => !entry.local.cancelled);
    let remaining = budget;
    const keptCancellations = cancellationUpdates.slice(0, remaining);
    remaining -= keptCancellations.length;
    const keptCreates = plan.pushCreate.slice(0, Math.max(0, remaining));
    remaining -= keptCreates.length;
    const keptUpdates = otherUpdates.slice(0, Math.max(0, remaining));
    plan.deferredPush = [
      ...plan.pushCreate.slice(keptCreates.length),
      ...otherUpdates.slice(keptUpdates.length).map((entry) => entry.local),
      ...cancellationUpdates.slice(keptCancellations.length).map((entry) => entry.local),
    ];
    plan.pushCreate = keptCreates;
    plan.pushUpdate = [...keptCancellations, ...keptUpdates];
  }

  return plan;
}

export type SyncResultForMerge = {
  pull: PullAction[];
  linked: Array<{
    aeviaEventId: string;
    googleEventId: string;
    googleSyncedHash?: string;
    googleUpdatedAt?: string;
    googleAccountEmail?: string;
  }>;
  accountEmail: string;
};

/**
 * Apply a sync result to the current local events. Edits made while the
 * sync was in flight are preserved (they stay dirty and push next sync)
 * instead of being overwritten by the pull merge.
 */
export function mergeSyncResult<T extends SyncEventInput & Record<string, unknown>>(
  current: T[],
  sent: SyncEventInput[],
  result: SyncResultForMerge,
  makeId: () => string,
): { events: T[]; imported: number; updated: number; cancelledCount: number; keptLocalEdits: number } {
  const sentHashById = new Map(sent.map((event) => [event.id, syncHash(event)]));
  const next = new Map(current.map((event) => [event.id, { ...event }]));
  const idByGoogleId = new Map<string, string>();
  for (const event of next.values()) {
    if (event.googleEventId && !idByGoogleId.has(event.googleEventId)) idByGoogleId.set(event.googleEventId, event.id);
  }

  for (const link of result.linked) {
    const event = next.get(link.aeviaEventId);
    if (!event) continue;
    event.googleEventId = link.googleEventId;
    event.googleAccountEmail = link.googleAccountEmail ?? result.accountEmail;
    if (link.googleSyncedHash) event.googleSyncedHash = link.googleSyncedHash;
    if (link.googleUpdatedAt) event.googleUpdatedAt = link.googleUpdatedAt;
    idByGoogleId.set(link.googleEventId, event.id);
  }

  let imported = 0;
  let updated = 0;
  let cancelledCount = 0;
  let keptLocalEdits = 0;
  for (const remote of result.pull) {
    const localId = (remote.localId && next.has(remote.localId) ? remote.localId : undefined) ??
      idByGoogleId.get(remote.googleEventId);
    if (!localId) {
      if (remote.cancelled) continue;
      const id = makeId();
      next.set(id, {
        id,
        googleEventId: remote.googleEventId,
        googleAccountEmail: result.accountEmail,
        googleSyncedHash: remote.googleSyncedHash,
        googleUpdatedAt: remote.googleUpdatedAt,
        title: remote.title,
        start: remote.start,
        durationMinutes: remote.durationMinutes,
        kind: "meeting",
        allDay: remote.allDay,
        allDayDate: remote.allDayDate,
        availability: remote.availability,
        responseStatus: remote.responseStatus,
        cancelled: false,
        origin: "user",
        locked: true,
      } as unknown as T);
      idByGoogleId.set(remote.googleEventId, id);
      imported += 1;
      continue;
    }
    const existing = next.get(localId)!;
    const editedDuringSync = sentHashById.has(localId) && syncHash(existing) !== sentHashById.get(localId);
    existing.googleEventId = remote.googleEventId;
    existing.googleAccountEmail = result.accountEmail;
    if (editedDuringSync) {
      keptLocalEdits += 1;
      // Advance the baseline to the pulled remote hash: the kept edit is
      // then local-only dirty and pushes next sync. Leaving the pre-sync
      // baseline made the next sync see both-changed and Google won,
      // silently discarding the "kept" edit (wave-2 QA P1 #4).
      existing.googleSyncedHash = remote.googleSyncedHash;
      if (remote.googleUpdatedAt) existing.googleUpdatedAt = remote.googleUpdatedAt;
      continue;
    }
    existing.title = remote.title;
    existing.start = remote.start;
    existing.durationMinutes = remote.durationMinutes;
    existing.allDay = remote.allDay;
    existing.allDayDate = remote.allDayDate;
    existing.availability = remote.availability;
    existing.responseStatus = remote.responseStatus;
    existing.cancelled = remote.cancelled;
    existing.googleSyncedHash = remote.googleSyncedHash;
    if (remote.googleUpdatedAt) existing.googleUpdatedAt = remote.googleUpdatedAt;
    if (remote.cancelled) cancelledCount += 1; else updated += 1;
  }

  // Drop exact duplicate local copies of the same Google event (left over
  // from pre-fix partial syncs); differing copies are kept and reported by
  // the server as duplicate-google-id skips instead of silently deleted.
  const seenGoogle = new Map<string, string>();
  const events: T[] = [];
  for (const event of next.values()) {
    if (event.googleEventId) {
      const hash = syncHash(event);
      const key = `${event.googleEventId}|${hash}`;
      if (seenGoogle.has(key)) continue;
      seenGoogle.set(key, event.id);
    }
    events.push(event);
  }
  return { events, imported, updated, cancelledCount, keptLocalEdits };
}

/**
 * Tombstone candidates from the last-synced snapshot: Google ids that were
 * linked at the last successful sync but are no longer present locally.
 * Callers must only use this when the local store is known to be loaded
 * (non-empty) and the snapshot belongs to the same Google account.
 */
export function tombstoneCandidates(snapshotGoogleIds: string[], current: Array<{ googleEventId?: string }>): string[] {
  const present = new Set(current.map((event) => event.googleEventId).filter(Boolean) as string[]);
  return [...new Set(snapshotGoogleIds)].filter((id) => id && !present.has(id));
}

/**
 * Local sync registry (snapshot + tombstones) identity. Keyed by BOTH the
 * Aevia user and the Google account: two Aevia accounts on one browser
 * sharing one Google account must never snapshot-diff each other's
 * snapshot — that tombstoned (deleted from Google) the other account's
 * events (wave-2 QA P1 #1). Returns null when either identity is unknown;
 * callers must then skip registry reads/writes entirely (fail safe, no
 * snapshot diff) rather than fall back to a Google-email-only key. The
 * pre-fix email-only key is never read again: its owner is unprovable.
 */
export type SyncRegistry = { snapshotGoogleIds: string[]; tombstones: string[] };

export function googleSyncRegistryKey(
  aeviaUserId: string | null | undefined,
  googleEmail: string | null | undefined,
): string | null {
  const user = aeviaUserId?.trim();
  const email = googleEmail?.trim().toLowerCase();
  if (!user || !email) return null;
  return `aevia-google-sync-registry:${user}:${email}`;
}

/** Pre-fix email-only key, exported only so callers can delete it unread. */
export function legacyGoogleSyncRegistryKey(googleEmail: string): string {
  return `aevia-google-sync-registry:${googleEmail.trim().toLowerCase()}`;
}

export function parseSyncRegistry(raw: string | null): SyncRegistry {
  try {
    const parsed = raw ? JSON.parse(raw) as Partial<SyncRegistry> : null;
    const strings = (value: unknown) =>
      Array.isArray(value) ? value.filter((id): id is string => typeof id === "string" && id.length > 0) : [];
    return { snapshotGoogleIds: strings(parsed?.snapshotGoogleIds), tombstones: strings(parsed?.tombstones) };
  } catch {
    return { snapshotGoogleIds: [], tombstones: [] };
  }
}

export function serializeSyncRegistry(registry: SyncRegistry): string {
  return JSON.stringify({
    snapshotGoogleIds: [...new Set(registry.snapshotGoogleIds)].slice(-5000),
    // Keep the NEWEST tombstones: slice(0, n) kept the oldest and dropped
    // the deletions most likely to resurrect.
    tombstones: [...new Set(registry.tombstones)].slice(-1000),
  });
}

/**
 * Google ids tombstoned by an event-list replacement: linked events that
 * were present before and are gone after. Every store path that removes
 * events routes through this (via the store helper) so delete-all /
 * delete-last cannot resurrect on the next pull (wave-2 QA P1 #6).
 * Events still present under the same Google id (dedupe/merge) are not
 * tombstoned.
 */
export function removedGoogleEventIds(
  previous: Array<{ id: string; googleEventId?: string }>,
  next: Array<{ id: string; googleEventId?: string }>,
): string[] {
  const nextIds = new Set(next.map((event) => event.id));
  const nextGoogleIds = new Set(next.map((event) => event.googleEventId).filter(Boolean) as string[]);
  return [...new Set(
    previous
      .filter((event) => event.googleEventId && !nextIds.has(event.id) && !nextGoogleIds.has(event.googleEventId))
      .map((event) => event.googleEventId!),
  )];
}

/** Union tombstones, newest kept, capped. */
export function mergeGoogleTombstones(existing: string[], added: Iterable<string>): string[] {
  return [...new Set([...existing, ...added])].slice(-1000);
}
