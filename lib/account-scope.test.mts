import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeScopedStoreValue, encodeScopedStoreValue, syncOwnerMismatch } from "./account-scope.ts";

test("owner envelope round-trips for the owning account", () => {
  const raw = encodeScopedStoreValue("user-a", JSON.stringify({ state: { tasks: [1] }, version: 0 }));
  const read = decodeScopedStoreValue(raw, "user-a");
  assert.equal(read.status, "ok");
  assert.match(read.status === "ok" ? read.value : "", /tasks/);
});

test("another account's enveloped state is never hydrated (cross-tab switch)", () => {
  const raw = encodeScopedStoreValue("user-a", JSON.stringify({ state: { tasks: [] }, version: 0 }));
  assert.equal(decodeScopedStoreValue(raw, "user-b").status, "wrong-owner");
});

test("legacy un-enveloped payloads remain readable, corrupt ones are flagged", () => {
  assert.equal(decodeScopedStoreValue(JSON.stringify({ state: {}, version: 0 }), "user-a").status, "ok");
  assert.equal(decodeScopedStoreValue("{not json", "user-a").status, "corrupt");
  assert.equal(decodeScopedStoreValue(JSON.stringify({ nope: true }), "user-a").status, "corrupt");
  assert.equal(decodeScopedStoreValue(null, "user-a").status, "missing");
});

test("sync is blocked whenever the live session is not the workspace owner", () => {
  assert.equal(syncOwnerMismatch("user-a", "user-a"), false);
  assert.equal(syncOwnerMismatch("user-a", "user-b"), true);
  assert.equal(syncOwnerMismatch("user-a", null), true);
  assert.equal(syncOwnerMismatch("", "user-a"), true);
});
