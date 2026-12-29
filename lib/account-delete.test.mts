import assert from "node:assert/strict";
import test from "node:test";
import { DELETE_TABLES, hasRecentAuth, revokeGoogleToken } from "./account-delete.ts";
test("recent auth: amr within 10 min passes, old/missing fails closed", () => {
  assert.equal(hasRecentAuth({ amr: [{ method: "password", timestamp: 1000 }] }, 1500), true);
  assert.equal(hasRecentAuth({ amr: [{ method: "password", timestamp: 1000 }] }, 2000), false);
  assert.equal(hasRecentAuth({}, 1000), false);
  assert.equal(hasRecentAuth(null, 1000), false);
  assert.equal(hasRecentAuth({ auth_time: 1000 }, 1100), true);
});
test("revoke retries once then fails closed; success stops", async () => {
  let calls = 0;
  const fail = async () => { calls += 1; return new Response(null, { status: 500 }); };
  assert.deepEqual(await revokeGoogleToken("t", fail as typeof fetch), { ok: false, status: 500 });
  assert.equal(calls, 2);
  calls = 0;
  const flaky = async () => { calls += 1; return new Response(null, { status: calls === 1 ? 500 : 200 }); };
  assert.deepEqual(await revokeGoogleToken("t", flaky as typeof fetch), { ok: true });
  const boom = async () => { throw new Error("offline"); };
  assert.deepEqual(await revokeGoogleToken("t", boom as unknown as typeof fetch), { ok: false, status: null });
});
test("delete table list includes ai_usage_counters and tombstone row last", () => {
  assert.ok(DELETE_TABLES.includes("ai_usage_counters"));
  assert.equal(DELETE_TABLES[DELETE_TABLES.length - 1], "user_preferences");
});

test("revoke treats invalid_token as already revoked, no retry", async () => {
  let calls = 0;
  const gone = async () => { calls += 1; return Response.json({ error: "invalid_token" }, { status: 400 }); };
  assert.deepEqual(await revokeGoogleToken("t", gone as typeof fetch), { ok: true });
  assert.equal(calls, 1);
});
