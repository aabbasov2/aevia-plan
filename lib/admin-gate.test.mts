import assert from "node:assert/strict";
import test from "node:test";
import {
  aalFromClaims, adminGateConfig, auditAdminAccess, isAdminIdentity, parseRequireAal2,
} from "./admin-gate.ts";

const UUID = "123e4567-e89b-12d3-a456-426614174000";
const identity = (over: Record<string, unknown> = {}) => ({
  id: UUID, email: "founder@example.com",
  emailConfirmedAt: "2026-01-01T00:00:00Z", aal: "aal1", ...over,
}) as Parameters<typeof isAdminIdentity>[0];

test("unset allowlists = nobody passes (fail-closed)", () => {
  assert.equal(isAdminIdentity(identity(), adminGateConfig({})), false);
  assert.equal(isAdminIdentity(identity({ id: null }), adminGateConfig({ ADMIN_USER_IDS: UUID })), false);
});

test("UUID allowlist: matching id passes, email alone never does", () => {
  const config = adminGateConfig({ ADMIN_USER_IDS: UUID, ADMIN_EMAILS: "founder@example.com" });
  assert.equal(isAdminIdentity(identity(), config), true);
  assert.equal(
    isAdminIdentity(identity({ id: "123e4567-e89b-12d3-a456-426614174001" }), config),
    false,
    "re-registered email with a different UUID must not pass",
  );
});

test("email fallback requires a confirmed email", () => {
  const config = adminGateConfig({ ADMIN_EMAILS: "Founder@Example.com" });
  assert.equal(isAdminIdentity(identity(), config), true);
  assert.equal(isAdminIdentity(identity({ emailConfirmedAt: null }), config), false);
  assert.equal(isAdminIdentity(identity({ email: "other@example.com" }), config), false);
});

test("AAL2 requirement blocks aal1 sessions (MFA preparation)", () => {
  const config = adminGateConfig({ ADMIN_USER_IDS: UUID, ADMIN_REQUIRE_AAL2: "1" });
  assert.equal(isAdminIdentity(identity({ aal: "aal1" }), config), false);
  assert.equal(isAdminIdentity(identity({ aal: "aal2" }), config), true);
  assert.equal(isAdminIdentity(identity({ aal: null }), config), false);
});

test("malformed UUID entries are dropped, not wildcards", () => {
  const config = adminGateConfig({ ADMIN_USER_IDS: "*,not-a-uuid" });
  assert.deepEqual(config.userIds, []);
  assert.equal(isAdminIdentity(identity(), config), false);
});

test("malformed ADMIN_USER_IDS does NOT fall back to the email allowlist (QA repro)", () => {
  // Wave-2 QA repro: ADMIN_USER_IDS=not-a-uuid + matching email
  // allowlist granted access, contradicting "if set, ONLY those UUIDs".
  const config = adminGateConfig({
    ADMIN_USER_IDS: "not-a-uuid",
    ADMIN_EMAILS: "founder@example.com",
  });
  assert.equal(config.userIdsConfigured, true);
  assert.equal(isAdminIdentity(identity(), config), false);
});

test("ADMIN_REQUIRE_AAL2: only explicit 1/true on, explicit 0/false off, garbage fails closed", () => {
  assert.equal(parseRequireAal2("1"), true);
  assert.equal(parseRequireAal2("true"), true);
  assert.equal(parseRequireAal2(" TRUE "), true);
  assert.equal(parseRequireAal2("0"), false);
  assert.equal(parseRequireAal2("false"), false);
  assert.equal(parseRequireAal2(""), false);
  assert.equal(parseRequireAal2(undefined), false);
  // Anything else the operator might type means they WANTED the
  // requirement: fail closed (require), never silently disable.
  for (const garbage of ["yes", "on", "2", "enabled", "aal2"]) {
    assert.equal(parseRequireAal2(garbage), true, garbage);
  }
  const config = adminGateConfig({ ADMIN_USER_IDS: UUID, ADMIN_REQUIRE_AAL2: "yes" });
  assert.equal(config.requireAal2, true);
  assert.equal(isAdminIdentity(identity({ aal: "aal1" }), config), false);
  assert.equal(isAdminIdentity(identity({ aal: "aal2" }), config), true);
});

test("aal claim is bound to the user: claims sub must match the resolved id", () => {
  assert.equal(aalFromClaims({ sub: UUID, aal: "aal2" }, UUID), "aal2");
  assert.equal(aalFromClaims({ sub: "123e4567-e89b-12d3-a456-426614174001", aal: "aal2" }, UUID), null);
  assert.equal(aalFromClaims({ aal: "aal2" }, UUID), null);
  assert.equal(aalFromClaims({ sub: UUID, aal: "aal2" }, null), null);
  assert.equal(aalFromClaims(null, UUID), null);
  assert.equal(aalFromClaims("aal2", UUID), null);
  // Identity-level: a mismatched claimsSub voids the MFA proof.
  const config = adminGateConfig({ ADMIN_USER_IDS: UUID, ADMIN_REQUIRE_AAL2: "1" });
  assert.equal(isAdminIdentity(identity({ aal: "aal2", claimsSub: UUID }), config), true);
  assert.equal(
    isAdminIdentity(identity({ aal: "aal2", claimsSub: "123e4567-e89b-12d3-a456-426614174001" }), config),
    false,
  );
});

test("audit webhook fetch carries an abort signal (bounded wait)", async () => {
  const realFetch = globalThis.fetch;
  const previousEnv = process.env.ADMIN_AUDIT_WEBHOOK_URL;
  let seenSignal: unknown = null;
  globalThis.fetch = (async (_url: string, init?: { signal?: unknown }) => {
    seenSignal = init?.signal ?? null;
    return { ok: true };
  }) as typeof fetch;
  process.env.ADMIN_AUDIT_WEBHOOK_URL = "https://example.invalid/audit";
  try {
    auditAdminAccess({ surface: "test", outcome: "denied", userId: null });
    await new Promise((r) => setTimeout(r, 0));
    assert.ok(seenSignal instanceof AbortSignal, "webhook fetch must be abortable (timeout)");
  } finally {
    globalThis.fetch = realFetch;
    if (previousEnv === undefined) delete process.env.ADMIN_AUDIT_WEBHOOK_URL;
    else process.env.ADMIN_AUDIT_WEBHOOK_URL = previousEnv;
  }
});
