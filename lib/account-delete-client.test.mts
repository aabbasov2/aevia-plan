import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { deletedAccountPath, withDeleteTimeout } from "./account-delete-client.ts";

test("deleted landing never bounces through app", () => {
  assert.equal(deletedAccountPath(false, false), "/signin?accountDataDeleted=1&googleRevoked=1");
  assert.equal(deletedAccountPath(true, false), "/signin?accountDataDeleted=1&googleRevoked=0");
});
test("delete timeout rejects hanging work", async () => {
  await assert.rejects(withDeleteTimeout(new Promise(() => {}), 5), /timeout/);
});
test("delete handler calls delete endpoint, not export-and-return", async () => {
  const source = await readFile(new URL("../components/settings/PrivacyDataCard.tsx", import.meta.url), "utf8");
  const handler = source.slice(source.indexOf("async function deleteAccountData"), source.indexOf("\n  return ("));
  assert.match(handler, /\/api\/account\/delete/);
  assert.doesNotMatch(handler, /\/api\/account\/export/);
  assert.match(handler, /signOut\(\{ scope: "local" \}\)/);
  assert.match(handler, /if \(!redirecting\) setDeleting\(false\)/);
});
