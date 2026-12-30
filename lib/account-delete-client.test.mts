import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { deleteReauthMethod, deletedAccountPath, withDeleteTimeout } from "./account-delete-client.ts";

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

test("inline delete reauth: password accounts use password, Google-only use email code", () => {
  assert.equal(deleteReauthMethod(["email"]), "password");
  assert.equal(deleteReauthMethod(["google", "email"]), "password");
  assert.equal(deleteReauthMethod(["google"]), "email-code");
  assert.equal(deleteReauthMethod([]), "email-code");
});
test("delete dialog reauths inline, never sign-out/sign-in", async () => {
  const source = await readFile(new URL("../components/settings/PrivacyDataCard.tsx", import.meta.url), "utf8");
  assert.match(source, /signInWithPassword/);
  assert.match(source, /verifyOtp\(\{ email: user\.email, token: emailCode/);
  assert.match(source, /signInWithOtp/);
  assert.doesNotMatch(source, /sign out and sign back in/i);
  const route = await readFile(new URL("../app/api/account/delete/route.ts", import.meta.url), "utf8");
  assert.doesNotMatch(route, /sign out and sign back in/i);
  assert.match(route, /hasRecentAuth/);
});
