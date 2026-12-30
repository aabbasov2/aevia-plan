import assert from "node:assert/strict";
import test from "node:test";
import { acceptanceRecord, hasRecordedAcceptance, TERMS_VERSION } from "./terms-acceptance.ts";

test("record carries version, timestamp, method, 18+ declaration", () => {
  const r = acceptanceRecord("email", new Date("2026-12-30T10:00:00Z"));
  assert.deepEqual(r, { v: TERMS_VERSION, at: "2026-12-30T10:00:00.000Z", method: "email", age18: true });
});
test("predicate accepts only the server-stamped app_metadata record", () => {
  const r = acceptanceRecord("gate");
  assert.equal(hasRecordedAcceptance({ terms_acceptance: r }, null), true);
  // user_metadata is user-writable: never proof on its own.
  assert.equal(hasRecordedAcceptance(null, { terms_acceptance: r }), false);
  assert.equal(hasRecordedAcceptance({}, { terms_acceptance: r }), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: r }, {}), true);
});
test("predicate rejects missing, stale-version, and malformed records", () => {
  assert.equal(hasRecordedAcceptance(null, null), false);
  assert.equal(hasRecordedAcceptance({}, {}), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: { ...acceptanceRecord("email"), v: "2020-01-01" } }, null), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: { v: TERMS_VERSION, at: "not-a-date", method: "email", age18: true } }, null), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: { v: TERMS_VERSION, at: new Date().toISOString(), method: "email", age18: false } }, null), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: "yes" }, null), false);
});

test("predicate rejects future-dated, backdated and forged-shape records", () => {
  const now = Date.parse("2026-12-30T12:00:00.000Z");
  const base = acceptanceRecord("gate", new Date(now));
  assert.equal(hasRecordedAcceptance({ terms_acceptance: base }, null, now), true);
  const future = acceptanceRecord("google", new Date("2099-01-01T00:00:00.000Z"));
  assert.equal(hasRecordedAcceptance({ terms_acceptance: future }, null, now), false);
  const backdated = { ...base, at: "2020-01-01T00:00:00.000Z" };
  assert.equal(hasRecordedAcceptance({ terms_acceptance: backdated }, null, now), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: { ...base, extra: 1 } }, null, now), false);
  const { method: _m, ...missing } = base;
  assert.equal(hasRecordedAcceptance({ terms_acceptance: missing }, null, now), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: { ...base, at: "2026-12-30" } }, null, now), false);
  assert.equal(hasRecordedAcceptance({ terms_acceptance: { ...base, method: "admin" } }, null, now), false);
});
