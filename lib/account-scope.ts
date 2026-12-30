/**
 * Account binding for locally persisted workspace state (inventory item 1).
 *
 * The persisted store lives under a per-user localStorage key, but a key
 * alone does not prove ownership: a tab that switches account mid-flight
 * can write account A's in-memory state under account B's key, and the
 * next sync then overwrites B's cloud workspace with A's. Every new write
 * is therefore wrapped in an owner envelope; reads for a different owner
 * return null. Pre-envelope (legacy) values are still readable so existing
 * users keep their local copy — they are re-wrapped on the next write.
 */

const ENVELOPE_MARKER = "__aeviaOwner";

export function encodeScopedStoreValue(ownerUserId: string, value: string): string {
  return JSON.stringify({ [ENVELOPE_MARKER]: ownerUserId, value });
}

export type ScopedStoreRead =
  | { status: "ok"; value: string }
  | { status: "missing" }
  | { status: "wrong-owner" }
  | { status: "corrupt" };

export function decodeScopedStoreValue(raw: string | null, ownerUserId: string): ScopedStoreRead {
  if (raw === null) return { status: "missing" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: "corrupt" };
  }
  if (parsed && typeof parsed === "object" && ENVELOPE_MARKER in parsed) {
    const envelope = parsed as Record<string, unknown>;
    if (envelope[ENVELOPE_MARKER] !== ownerUserId) return { status: "wrong-owner" };
    return typeof envelope.value === "string"
      ? { status: "ok", value: envelope.value }
      : { status: "corrupt" };
  }
  // Legacy un-enveloped zustand persist payload: { state, version }.
  if (parsed && typeof parsed === "object" && "state" in parsed) {
    return { status: "ok", value: raw };
  }
  return { status: "corrupt" };
}

/** True when a sync must be blocked because the live session is not the workspace owner. */
export function syncOwnerMismatch(workspaceOwnerId: string, sessionUserId: string | null | undefined): boolean {
  return !workspaceOwnerId || !sessionUserId || workspaceOwnerId !== sessionUserId;
}

/**
 * "Workspace fully loaded" marker (wave-3 QA P1 #6 follow-up).
 *
 * The Google sync snapshot-diff needs to tell two empty event lists
 * apart: "loaded, and the user really deleted everything" (diff must
 * tombstone the whole snapshot) vs "half-hydrated store before the
 * cloud/local load finished" (diff must not run at all — it would
 * mass-delete Google events). A bare `events.length > 0` check cannot
 * distinguish them and resurrected delete-all. CloudSyncProvider marks
 * the owner once a workspace has actually been applied for them; the
 * marker is owner-bound so account A's load never licenses a diff
 * against account B's snapshot.
 */
let loadedWorkspaceOwnerId = "";

export function markWorkspaceLoaded(ownerUserId: string): void {
  if (ownerUserId) loadedWorkspaceOwnerId = ownerUserId;
}

export function workspaceLoadedFor(ownerUserId: string | null | undefined): boolean {
  return Boolean(ownerUserId) && loadedWorkspaceOwnerId === ownerUserId;
}

export function clearWorkspaceLoaded(): void {
  loadedWorkspaceOwnerId = "";
}
