// Wave-3 lane A regression tests: cross-account data safety.
//
// Scenarios the wave-2 suite missed (all failures were BETWEEN units):
// two Aevia accounts sharing one browser + one Google account, two
// syncs, delete-all / delete-last while the sync control is unmounted,
// an intent/draft left by a previous visitor, and a cloud save racing
// an account switch. Pure helpers only — no live Google/Supabase calls.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  googleSyncRegistryKey,
  legacyGoogleSyncRegistryKey,
  mergeGoogleTombstones,
  parseSyncRegistry,
  removedGoogleEventIds,
  serializeSyncRegistry,
  tombstoneCandidates,
  type SyncRegistry,
} from "./calendar-sync.ts";
import {
  clearWorkspaceLoaded,
  markWorkspaceLoaded,
  syncOwnerMismatch,
  workspaceLoadedFor,
} from "./account-scope.ts";
import {
  claimIntentForUser,
  clearIntent,
  makeIntent,
  readIntent,
  saveIntent,
} from "./intent.ts";
import { draftKey, parseDraft } from "./onboarding-draft.ts";

const EMAIL = "Shared@Example.com";

function fakeStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
    map,
  };
}

// --- P1 #1: registry keyed by Aevia user + Google email -------------------

test("two Aevia accounts sharing one Google account get different registry keys", () => {
  const keyA = googleSyncRegistryKey("user-a", EMAIL);
  const keyB = googleSyncRegistryKey("user-b", EMAIL);
  assert.ok(keyA && keyB);
  assert.notEqual(keyA, keyB);
  // Email matching is case-insensitive; identity is never email-only.
  assert.equal(googleSyncRegistryKey("user-a", "shared@example.com"), keyA);
  assert.notEqual(keyA, legacyGoogleSyncRegistryKey(EMAIL));
});

test("registry key is null when either identity is unknown (fail safe, no diff)", () => {
  assert.equal(googleSyncRegistryKey("", EMAIL), null);
  assert.equal(googleSyncRegistryKey("user-a", ""), null);
  assert.equal(googleSyncRegistryKey(null, EMAIL), null);
  assert.equal(googleSyncRegistryKey("user-a", undefined), null);
});

test("two-account first sync: account B never snapshot-diffs account A's snapshot", () => {
  // Browser-local registries, one per (aeviaUser, googleEmail) key.
  const storage = fakeStorage();
  const write = (uid: string, registry: SyncRegistry) => {
    const key = googleSyncRegistryKey(uid, EMAIL)!;
    storage.setItem(key, serializeSyncRegistry(registry));
  };
  const read = (uid: string): SyncRegistry => {
    const key = googleSyncRegistryKey(uid, EMAIL)!;
    return parseSyncRegistry(storage.getItem(key));
  };
  // Account A syncs two Google events.
  write("user-a", { snapshotGoogleIds: ["g-1", "g-2"], tombstones: [] });
  // Account B signs in on the same browser, same Google account, empty
  // workspace. B's registry is empty, so B's snapshot diff is empty —
  // under the old email-only key B would have tombstoned g-1 and g-2,
  // deleting A's events from Google.
  const registryB = read("user-b");
  assert.deepEqual(registryB.snapshotGoogleIds, []);
  assert.deepEqual(tombstoneCandidates(registryB.snapshotGoogleIds, []), []);
  // A's own registry is untouched by B's read.
  assert.deepEqual(read("user-a").snapshotGoogleIds, ["g-1", "g-2"]);
});

// --- P1 #6: delete-all / delete-last --------------------------------------

test("delete-all: snapshot diff tombstones the whole snapshot once loaded", () => {
  const snapshot = ["g-1", "g-2", "g-3"];
  assert.deepEqual(tombstoneCandidates(snapshot, []), snapshot);
  // Same for the store-side central helper every removal path uses.
  const events = snapshot.map((googleEventId, i) => ({ id: `e-${i}`, googleEventId }));
  assert.deepEqual(removedGoogleEventIds(events, []), snapshot);
});

test("delete-last via a removal path tombstones exactly that Google id", () => {
  const previous = [
    { id: "e-1", googleEventId: "g-1" },
    { id: "e-2", googleEventId: "g-2" },
    { id: "e-3" }, // local-only: never tombstoned
  ];
  assert.deepEqual(removedGoogleEventIds(previous, previous.slice(0, 2)), []);
  assert.deepEqual(removedGoogleEventIds(previous, [previous[0]]), ["g-2"]);
  // An event still present under the same Google id (dedupe) is not tombstoned.
  assert.deepEqual(
    removedGoogleEventIds(previous, [{ id: "e-9", googleEventId: "g-2" }, previous[0]]),
    [],
  );
});

test("loaded-empty vs half-hydrated: the loaded marker is owner-bound", () => {
  clearWorkspaceLoaded();
  // Half-hydrated: nothing marked loaded yet — no diff may run, for anyone.
  assert.equal(workspaceLoadedFor("user-a"), false);
  markWorkspaceLoaded("user-a");
  assert.equal(workspaceLoadedFor("user-a"), true);
  // Account A's load never licenses a diff against account B's snapshot.
  assert.equal(workspaceLoadedFor("user-b"), false);
  assert.equal(workspaceLoadedFor(""), false);
  assert.equal(workspaceLoadedFor(null), false);
  clearWorkspaceLoaded();
  assert.equal(workspaceLoadedFor("user-a"), false);
});

test("registry truncation keeps the NEWEST tombstones, not the oldest", () => {
  const tombstones = Array.from({ length: 1005 }, (_, i) => `g-${i}`);
  const roundTripped = parseSyncRegistry(serializeSyncRegistry({ snapshotGoogleIds: [], tombstones }));
  assert.equal(roundTripped.tombstones.length, 1000);
  assert.equal(roundTripped.tombstones[0], "g-5");
  assert.equal(roundTripped.tombstones.at(-1), "g-1004");
  // Same rule for the store-side union helper.
  const merged = mergeGoogleTombstones(tombstones.slice(0, 600), tombstones.slice(600));
  assert.equal(merged.length, 1000);
  assert.equal(merged.at(-1), "g-1004");
  assert.ok(!merged.includes("g-0"));
});

// --- P1 #5: cloud save owner guard ----------------------------------------

test("cloud save is rejected whenever session uid differs from workspace owner", () => {
  assert.equal(syncOwnerMismatch("user-a", "user-a"), false);
  assert.equal(syncOwnerMismatch("user-a", "user-b"), true);
  assert.equal(syncOwnerMismatch("user-a", null), true);
  assert.equal(syncOwnerMismatch("", "user-a"), true);
});

// --- P1 #3: intent + draft are account-scoped ------------------------------

test("intent bound to account A is deleted unread for account B", () => {
  const storage = fakeStorage();
  saveIntent(makeIntent("A's secret thesis", "signup")!, storage);
  // A claims it during onboarding: now bound to A.
  const claimed = claimIntentForUser("user-a", Date.now(), storage);
  assert.equal(claimed?.title, "A's secret thesis");
  assert.equal(claimed?.ownerId, "user-a");
  // B on the same browser must not see it, and the read destroys it.
  assert.equal(claimIntentForUser("user-b", Date.now(), storage), null);
  assert.equal(readIntent(Date.now(), storage), null);
});

test("unbound intent is claimed by the first account and hidden from the next", () => {
  const storage = fakeStorage();
  saveIntent(makeIntent("typed before signup", "trial")!, storage);
  assert.equal(claimIntentForUser("user-b", Date.now(), storage)?.ownerId, "user-b");
  assert.equal(claimIntentForUser("user-a", Date.now(), storage), null);
  clearIntent(storage);
  assert.equal(readIntent(Date.now(), storage), null);
});

test("onboarding draft keys are per-account and drafts round-trip", () => {
  assert.notEqual(draftKey("user-a"), draftKey("user-b"));
  const draft = {
    step: 1, task: "A only", hours: 3, deadline: "2027-01-10", deadlineTime: "17:00",
    strategy: "balanced", start: "09:00", end: "20:00", plan: "free",
    lunchEnabled: true, sleepStart: "", sleepEnd: "", weekIntent: "work-study",
    sessionMinutes: 60, savedAt: Date.now(),
  };
  const parsed = parseDraft(JSON.stringify(draft));
  assert.equal(parsed?.task, "A only");
  // Expired drafts never restore into any account.
  assert.equal(parseDraft(JSON.stringify({ ...draft, savedAt: Date.now() - 8 * 24 * 3600_000 })), null);
});
