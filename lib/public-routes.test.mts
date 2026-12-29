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
