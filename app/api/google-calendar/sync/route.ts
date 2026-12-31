import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-guard";
import {
  getGoogleAccessToken,
  getGoogleConnection,
  googleApiRequest,
  GoogleCalendarApiError,
  googleCalendarIsConfigured,
} from "@/lib/google-calendar-server";
import {
  deterministicGoogleEventId,
  googleEventTime,
  normalizeSyncFields,
  partitionValidSyncEvents,
  planGoogleSync,
  syncHash,
  SYNC_WINDOW_FUTURE_DAYS,
  SYNC_WINDOW_PAST_DAYS,
  type RemoteSyncEvent,
  type SyncEventInput,
} from "@/lib/calendar-sync";

export const maxDuration = 60;

type GoogleEvent = {
  id?: string;
  status?: string;
  summary?: string;
  updated?: string;
  transparency?: string;
  recurringEventId?: string;
  originalStartTime?: { date?: string; dateTime?: string; timeZone?: string };
  start?: { date?: string; dateTime?: string; timeZone?: string };
  end?: { date?: string; dateTime?: string; timeZone?: string };
  attendees?: Array<{ self?: boolean; responseStatus?: string }>;
  extendedProperties?: { private?: Record<string, string> };
};

function remoteFromGoogle(remote: GoogleEvent): RemoteSyncEvent | null {
  if (!remote.id) return null;
  // Cancelled recurring instances often arrive with no start of their
  // own; Google puts the instance's real start in originalStartTime.
  // Without any start at all there is nothing to place or tombstone —
  // never substitute "now" (that overwrote local events with a
  // placeholder in wave-2 QA).
  const effectiveStart = remote.start ?? remote.originalStartTime;
  const allDay = Boolean(effectiveStart?.date && !effectiveStart?.dateTime);
  const startText = effectiveStart?.dateTime ?? effectiveStart?.date;
  if (!startText) return null;
  // All-day start is a date, not an instant: keep allDayDate as the truth
  // and store UTC midnight only as the legacy instant placeholder.
  const start = allDay
    ? new Date(`${effectiveStart!.date}T00:00:00.000Z`)
    : new Date(startText);
  const endText = remote.end?.dateTime ?? remote.end?.date;
  const end = endText
    ? new Date(remote.end?.dateTime ?? `${endText}T00:00:00.000Z`)
    : new Date(start.getTime() + 60 * 60_000);
  const durationMinutes = Math.max(1, Math.min(7 * 24 * 60, Math.round((end.getTime() - start.getTime()) / 60_000) || 60));
  const self = remote.attendees?.find((attendee) => attendee.self);
  return {
    googleEventId: remote.id,
    aeviaEventId: remote.extendedProperties?.private?.aeviaEventId,
    title: (remote.summary?.trim() || "Untitled event").slice(0, 300),
    start: start.toISOString(),
    durationMinutes,
    allDay,
    allDayDate: allDay ? effectiveStart!.date : undefined,
    cancelled: remote.status === "cancelled",
    updated: remote.updated,
    availability: remote.transparency === "transparent" ? "free" : "busy",
    responseStatus: ["accepted", "tentative", "declined"].includes(self?.responseStatus ?? "")
      ? self!.responseStatus as RemoteSyncEvent["responseStatus"] : undefined,
    recurringEventId: remote.recurringEventId,
    privateProperties: remote.extendedProperties?.private,
  };
}

function pushBody(event: SyncEventInput, preservePrivate?: Record<string, string>) {
  const normalized = normalizeSyncFields(event);
  return {
    summary: normalized.title,
    ...googleEventTime(event),
    // Explicit both ways: omitting status left restored events cancelled.
    status: event.cancelled ? "cancelled" : "confirmed",
    transparency: normalized.availability === "free" ? "transparent" : "opaque",
    extendedProperties: { private: { ...preservePrivate, aeviaEventId: event.id } },
  };
}

async function mapWithConcurrency<T>(items: T[], limit: number, run: (item: T) => Promise<void>) {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const item = items[index];
      index += 1;
      await run(item);
    }
  });
  await Promise.all(workers);
}

export async function POST(request: Request) {
  // Shared guard (SEC-AUTHZ-01): auth + fail-closed Origin check + rate
  // bucket. This handler previously authenticated in-handler only, so a
  // cross-site POST riding the session cookie could drive a sync (CSRF)
  // and nothing rate-limited it.
  const guard = await requireApiUser(request, "google-calendar-sync");
  if (guard.response) return guard.response;
  const user = { id: guard.userId };
  if (!googleCalendarIsConfigured()) return NextResponse.json({ error: "Google Calendar is not configured yet." }, { status: 503 });
  const payload = await request.json().catch(() => null);
  if (!payload || !Array.isArray(payload.events) || payload.events.length > 5000) {
    return NextResponse.json({ error: "Calendar sync data is invalid." }, { status: 400 });
  }
  // Per-event validation: poison events are skipped + reported, never a
  // whole-batch rejection that bricks every future sync.
  const { valid: localEvents, skipped: invalidSkipped } = partitionValidSyncEvents(payload.events);
  const tombstoneGoogleIds = Array.isArray(payload.deletedGoogleEventIds)
    ? payload.deletedGoogleEventIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 1024).slice(0, 1000)
    : [];

  try {
    const connection = await getGoogleConnection(user.id);
    if (!connection) return NextResponse.json({ error: "Connect a Google Calendar account first." }, { status: 409 });
    const accessToken = await getGoogleAccessToken(connection);
    const accountEmail = connection.google_email;

    // 1. Pull first. Pushing first (the old order) reverted every
    //    Google-side edit with Aevia's stale copy before the pull ran.
    const now = new Date();
    const timeMin = new Date(now.getTime() - SYNC_WINDOW_PAST_DAYS * 86_400_000).toISOString();
    const timeMax = new Date(now.getTime() + SYNC_WINDOW_FUTURE_DAYS * 86_400_000).toISOString();
    const pulled: GoogleEvent[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ timeMin, timeMax, singleEvents: "true", showDeleted: "true", maxResults: "2500", orderBy: "startTime" });
      if (pageToken) params.set("pageToken", pageToken);
      const page = await googleApiRequest(accessToken, `/calendars/primary/events?${params.toString()}`) as { items?: GoogleEvent[]; nextPageToken?: string };
      pulled.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken && pulled.length < 10_000);
    const pullTruncated = Boolean(pageToken);
    const remoteEvents = pulled.map(remoteFromGoogle).filter((event): event is RemoteSyncEvent => Boolean(event));

    // 2. Plan: dirty-only pushes, Google-wins pulls/conflicts, tombstones,
    //    adoption of partial-sync orphans, account-mismatch skips.
    const plan = planGoogleSync(localEvents, remoteEvents, {
      accountEmail,
      tombstoneGoogleIds,
      pullComplete: !pullTruncated,
      now,
    });

    // 3. Execute pushes with bounded concurrency and per-event isolation:
    //    one failing event is reported, the rest still sync, and partial
    //    link progress is always returned (no duplicate-on-retry window).
    const linked: Array<{ aeviaEventId: string; googleEventId: string; googleSyncedHash: string; googleUpdatedAt?: string; googleAccountEmail: string }> =
      plan.stamps.map((stamp) => ({ ...stamp, googleAccountEmail: accountEmail }));
    const failures: Array<{ id: string; title: string; reason: string }> = [];
    const confirmedTombstones: string[] = [];

    const recordFailure = (event: SyncEventInput, error: unknown) => {
      const reason = error instanceof GoogleCalendarApiError
        ? error.status === 403 ? "google-denied" : error.status === 429 ? "rate-limited" : `google-${error.status}`
        : "network";
      failures.push({ id: event.id, title: event.title, reason });
    };

    await mapWithConcurrency(plan.pushCreate, 5, async (event) => {
      const deterministicId = deterministicGoogleEventId(event.id);
      try {
        const result = await googleApiRequest(accessToken, "/calendars/primary/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: deterministicId, ...pushBody(event) }),
        }) as GoogleEvent;
        if (result.id) {
          linked.push({ aeviaEventId: event.id, googleEventId: result.id, googleSyncedHash: syncHash(event), googleUpdatedAt: result.updated, googleAccountEmail: accountEmail });
        }
      } catch (error) {
        if (error instanceof GoogleCalendarApiError && error.status === 409) {
          // Already created by an earlier partial sync: adopt, don't duplicate.
          try {
            const existing = await googleApiRequest(accessToken, `/calendars/primary/events/${encodeURIComponent(deterministicId)}`) as GoogleEvent;
            const ownerId = existing.extendedProperties?.private?.aeviaEventId;
            if (existing.id && (!ownerId || ownerId === event.id)) {
              const updated = await googleApiRequest(accessToken, `/calendars/primary/events/${encodeURIComponent(deterministicId)}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(pushBody(event, existing.extendedProperties?.private)),
              }) as GoogleEvent;
              linked.push({ aeviaEventId: event.id, googleEventId: deterministicId, googleSyncedHash: syncHash(event), googleUpdatedAt: updated.updated, googleAccountEmail: accountEmail });
              return;
            }
          } catch (adoptError) {
            recordFailure(event, adoptError);
            return;
          }
        }
        recordFailure(event, error);
      }
    });

    await mapWithConcurrency(plan.pushUpdate, 5, async ({ local, remote }) => {
      try {
        const result = await googleApiRequest(accessToken, `/calendars/primary/events/${encodeURIComponent(remote.googleEventId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pushBody(local, remote.privateProperties)),
        }) as GoogleEvent;
        linked.push({ aeviaEventId: local.id, googleEventId: remote.googleEventId, googleSyncedHash: syncHash(local), googleUpdatedAt: result.updated, googleAccountEmail: accountEmail });
      } catch (error) {
        recordFailure(local, error);
      }
    });

    await mapWithConcurrency(plan.tombstoneDeletes, 5, async (googleEventId) => {
      try {
        await googleApiRequest(accessToken, `/calendars/primary/events/${encodeURIComponent(googleEventId)}`, { method: "DELETE" });
        confirmedTombstones.push(googleEventId);
      } catch (error) {
        if (error instanceof GoogleCalendarApiError && (error.status === 404 || error.status === 410)) {
          confirmedTombstones.push(googleEventId);
        }
        // Other failures keep the tombstone for the next sync.
      }
    });

    return NextResponse.json({
      accountEmail,
      events: plan.pull,
      linked,
      skipped: [...invalidSkipped, ...plan.skipped],
      conflicts: plan.conflicts,
      failures,
      deferred: plan.deferredPush.length,
      confirmedTombstones,
      pullTruncated,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("Reconnect your calendar")) {
      return NextResponse.json({ error: "Google authorization expired. Reconnect your calendar." }, { status: 401 });
    }
    if (error instanceof GoogleCalendarApiError && error.status === 403) {
      return NextResponse.json({ error: "Google denied calendar access. Reconnect and approve event read/write access." }, { status: 403 });
    }
    if (error instanceof GoogleCalendarApiError && error.status === 429) {
      return NextResponse.json({ error: "Google Calendar is rate limiting requests. Try again shortly." }, { status: 429 });
    }
    console.error("Google Calendar sync failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "Google Calendar sync failed. Try again in a moment." }, { status: 502 });
  }
}
