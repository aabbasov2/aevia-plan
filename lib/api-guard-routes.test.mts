import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// SEC-AUTHZ-01 regression guard: every state-changing API route must sit
// behind the shared auth+Origin guard, a webhook signature, or — for the
// anonymous-by-design analytics routes — the fail-closed sameOrigin()
// helper plus a fail-closed shared rate limit.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("google calendar sync/disconnect route through requireApiUser", () => {
  for (const path of [
    "app/api/google-calendar/sync/route.ts",
    "app/api/google-calendar/disconnect/route.ts",
  ]) {
    const source = read(path);
    assert.ok(/requireApiUser\(request, "google-calendar-(sync|disconnect)"\)/.test(source),
      `${path} must call requireApiUser (auth + Origin + rate bucket)`);
    assert.ok(!/getAeviaUser\(\)/.test(source),
      `${path} must not fall back to in-handler-only auth`);
  }
});

test("analytics routes keep their equivalent anonymous guard", () => {
  for (const path of [
    "app/api/analytics/event/route.ts",
    "app/api/analytics/consent/route.ts",
  ]) {
    const source = read(path);
    assert.ok(source.includes("sameOrigin(request)"), `${path} must check sameOrigin`);
    assert.ok(source.includes("checkSharedRateLimit"), `${path} must rate-limit`);
    assert.ok(source.includes("failClosed: true"), `${path} rate limit must fail closed`);
  }
  const helper = read("app/api/analytics/consent-cookie.ts");
  assert.ok(helper.includes("if (!origin) return false"), "sameOrigin rejects a missing Origin");
  assert.ok(
    helper.includes("new URL(origin).host === new URL(request.url).host"),
    "sameOrigin compares Origin host to request host",
  );
});
