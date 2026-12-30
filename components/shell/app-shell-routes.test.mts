import assert from "node:assert/strict";
import test from "node:test";
import { shellMode as mode } from "./app-shell-routes.ts";
import { isPublicRoute } from "../../lib/public-routes.ts";
const shellMode = (p: string) => mode(p, isPublicRoute);

test("known public/legal/auth routes render bare", () => {
  for (const p of ["/", "/signin", "/signup", "/privacy", "/terms", "/pricing", "/trial", "/compare", "/compare/notion", "/onboarding", "/settings/password", "/admin/analytics"]) {
    assert.equal(shellMode(p), "bare", p);
  }
});
test("known MVP app routes render in the app shell", () => {
  for (const p of ["/today", "/plan", "/tasks", "/calendar", "/aevia", "/thoughts", "/projects", "/commitments", "/inbox", "/focus-world", "/membership"]) {
    assert.equal(shellMode(p), "app", p);
  }
});
test("unknown routes are not-found, never Coming soon", () => {
  for (const p of ["/nope", "/today/nope", "/settings", "/settings/nope", "/admin", "/admin/nope", "/plan/nope", "/signup/nope"]) {
    assert.equal(shellMode(p), "not-found", p);
  }
});
