import assert from "node:assert/strict";
import test from "node:test";
import {
  joinWaitlist,
  normalizeWaitlistEmail,
  waitlistSource,
  type WaitlistAdmin,
} from "./waitlist.ts";

test("email validation mirrors the auth form's rules", () => {
  assert.equal(normalizeWaitlistEmail("  Student@Uni.Example.EE "), "student@uni.example.ee");
  assert.equal(normalizeWaitlistEmail("a@b.co"), "a@b.co");
  for (const bad of ["", "plain", "a@b", "a b@c.co", "a@b .co", "@x.co", "a@", 42, null, undefined, {}]) {
    assert.equal(normalizeWaitlistEmail(bad), null, String(bad));
  }
  assert.equal(normalizeWaitlistEmail(`${"a".repeat(310)}@example.com`), null, "over the 320 cap");
});

test("source is allowlisted, defaulting to landing", () => {
  assert.equal(waitlistSource("pricing"), "pricing");
  assert.equal(waitlistSource("signup"), "signup");
  assert.equal(waitlistSource("landing"), "landing");
  assert.equal(waitlistSource("evil"), "landing");
  assert.equal(waitlistSource(undefined), "landing");
  assert.equal(waitlistSource(7), "landing");
});

function fakeAdmin(error: { code?: string } | null, capture?: { table?: string; row?: Record<string, string> }): WaitlistAdmin {
  return {
    from(table: string) {
      return {
        async insert(row: Record<string, string>) {
          if (capture) { capture.table = table; capture.row = row; }
          return { error };
        },
      };
    },
  };
}

test("join inserts into waitlist and reports joined", async () => {
  const capture: { table?: string; row?: Record<string, string> } = {};
  const result = await joinWaitlist(fakeAdmin(null, capture), "a@b.co", "landing");
  assert.deepEqual(result, { status: "joined" });
  assert.equal(capture.table, "waitlist");
  assert.deepEqual(capture.row, { email: "a@b.co", source: "landing" });
});

test("a duplicate address is a friendly state, never an error", async () => {
  const result = await joinWaitlist(fakeAdmin({ code: "23505" }), "a@b.co", "landing");
  assert.deepEqual(result, { status: "duplicate" });
});

test("other failures are unavailable, never a false joined", async () => {
  assert.deepEqual(await joinWaitlist(fakeAdmin({ code: "42P01" }), "a@b.co", "landing"), { status: "unavailable" });
  assert.deepEqual(await joinWaitlist(fakeAdmin({}), "a@b.co", "landing"), { status: "unavailable" });
  const throwing: WaitlistAdmin = {
    from() {
      return { async insert() { throw new Error("boom"); } };
    },
  };
  assert.deepEqual(await joinWaitlist(throwing, "a@b.co", "landing"), { status: "unavailable" });
});
