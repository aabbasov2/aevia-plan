import assert from "node:assert/strict";
import test from "node:test";
import { isPublicRoute, safeNextPath } from "./public-routes.ts";

test("safeNextPath rejects open-redirect payloads", () => {
  for (const payload of ["//evil.com", "/\\evil.com", "/%09/evil.com", "/..//evil.com", "https://evil.com", "/\t/evil.com", "", null, undefined]) {
    assert.equal(safeNextPath(payload as string), "/today", String(payload));
  }
});

test("safeNextPath keeps valid internal paths", () => {
  assert.equal(safeNextPath("/today"), "/today");
  assert.equal(safeNextPath("/calendar?view=week#top"), "/calendar?view=week#top");
});

test("only explicit auth routes are public", () => {
  assert.equal(isPublicRoute("/auth/callback"), true);
  assert.equal(isPublicRoute("/auth/anything-else"), false);
  assert.equal(isPublicRoute("/today"), false);
});
import { isAppRoute } from "./public-routes.ts";
test("compare alternatives public, unknown not app route (true 404)", () => {
  assert.equal(isPublicRoute("/compare/motion-alternative"), true);
  assert.equal(isAppRoute("/today"), true);
  assert.equal(isAppRoute("/no-such-page"), false);
});

test("signup estimate route is public (capped in-route)", () => { assert.equal(isPublicRoute("/api/ai/estimate-task"), true); assert.equal(isPublicRoute("/api/ai/interpret-task"), false); });

test("plan/membership/admin are auth-gated app routes, never public (item 24)", () => {
  for (const route of ["/plan", "/membership", "/admin", "/admin/analytics", "/pitch"]) {
    assert.equal(isAppRoute(route), true, route);
    assert.equal(isPublicRoute(route), false, route);
  }
});
