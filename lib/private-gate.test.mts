import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import {
  PRIVATE_ACCESS_COOKIE,
  PRIVATE_ACCESS_TOKEN,
  accessTokenMatches,
  gateDecision,
  hasPrivateAccess,
  isAccessPath,
  privateAccessPath,
} from "./private-gate.ts";
import { isPublicRoute } from "./public-routes.ts";

// Private-launch gate (Aziz, 2 Jan 2027): the app is reachable only via
// the secret access link; marketing stays public; signup/checkout shut.

test("access token is a fresh 256-bit hex secret", () => {
  assert.match(PRIVATE_ACCESS_TOKEN, /^[0-9a-f]{64}$/);
  assert.equal(privateAccessPath(), `/access/${PRIVATE_ACCESS_TOKEN}`);
  assert.equal(PRIVATE_ACCESS_COOKIE, "aevia-access");
});

test("token matching is exact and total", () => {
  assert.equal(accessTokenMatches(PRIVATE_ACCESS_TOKEN), true);
  assert.equal(accessTokenMatches(PRIVATE_ACCESS_TOKEN.toUpperCase()), false);
  assert.equal(accessTokenMatches(PRIVATE_ACCESS_TOKEN.slice(0, 63)), false);
  assert.equal(accessTokenMatches("0".repeat(64)), false);
  assert.equal(accessTokenMatches(""), false);
  assert.equal(accessTokenMatches(null), false);
  assert.equal(accessTokenMatches(undefined), false);
  assert.equal(hasPrivateAccess(PRIVATE_ACCESS_TOKEN), true);
  assert.equal(hasPrivateAccess("aevia-access"), false);
  assert.equal(hasPrivateAccess(null), false);
});

test("gate classification: the public set stays open", () => {
  for (const path of [
    "/", "/pricing", "/blog", "/blog/some-post", "/guides", "/guides/x",
    "/compare", "/compare/motion-alternative", "/faq", "/privacy",
    "/terms", "/accessibility", "/trial", "/capacity-checker", "/et",
    "/for-working-students", "/best-ai-planner-for-working-students",
    "/auth/callback", "/auth/confirm",
    // Already-public API exceptions keep their current behaviour:
    "/api/billing/webhook", "/api/analytics/event", "/api/ai/estimate-task",
    // The one new public endpoint:
    "/api/waitlist",
  ]) {
    assert.equal(gateDecision(path), "open", path);
  }
});

test("gate classification: app, auth and admin are gated", () => {
  for (const path of [
    "/today", "/calendar", "/tasks", "/plan", "/settings", "/onboarding",
    "/membership", "/aevia", "/inbox", "/projects", "/commitments",
    "/thoughts", "/focus-world", "/pitch",
    "/admin", "/admin/analytics",
    "/signin", "/signup", "/forgot-password", "/reset-password",
    "/api/billing/checkout", "/api/billing/portal", "/api/account/terms-acceptance",
    "/api/ai/interpret-command", "/api/google-calendar/connect",
  ]) {
    assert.equal(gateDecision(path), "gated", path);
  }
});

test("waitlist endpoint is public in the shared classification too", () => {
  // updateSession's own signed-out check reads isPublicRoute: the
  // waitlist must be public there as well, or the gate's "open" decision
  // would still end in a 401 before the route runs.
  assert.equal(isPublicRoute("/api/waitlist"), true);
});

test("gate classification: the access path reaches its handler", () => {
  assert.equal(gateDecision(privateAccessPath()), "access");
  assert.equal(gateDecision("/access/anything-else"), "access");
  assert.equal(isAccessPath("/access/x"), true);
  // /accessibility is a public legal page, not the access route.
  assert.equal(isAccessPath("/accessibility"), false);
  assert.equal(gateDecision("/accessibility"), "open");
});

// --- Source guards: the token must never leak ---------------------------

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}
const SOURCE_FILES = [
  "middleware.ts",
  ...walk("app"),
  ...walk("components"),
  ...walk("lib"),
].filter((file) => /\.(ts|tsx|mts)$/.test(file));

test("the access token literal exists only in lib/private-gate.ts", () => {
  const hits = SOURCE_FILES.filter((file) =>
    readFileSync(file, "utf8").includes(PRIVATE_ACCESS_TOKEN),
  );
  assert.deepEqual(hits, ["lib/private-gate.ts"]);
});

test("only allowlisted server files import the secret gate module", () => {
  const allowed = new Set([
    "middleware.ts",
    "lib/supabase/update-session.ts",
    "app/access/[token]/route.ts",
    "lib/private-gate.test.mts",
  ]);
  for (const file of SOURCE_FILES) {
    const text = readFileSync(file, "utf8");
    if (!/from\s+["'][^"']*private-gate["']/.test(text)) continue;
    assert.ok(allowed.has(file), `${file} imports private-gate but is not allowlisted`);
    assert.doesNotMatch(text, /"use client"/, `${file} must never be a client module`);
  }
});

// --- Wiring guards (the pattern of lib/onboarding-gate.test.mts) --------

test("wiring: session middleware enforces the gate before session flow", () => {
  const updateSession = readFileSync("lib/supabase/update-session.ts", "utf8");
  assert.match(updateSession, /gateDecision\(pathname\)/);
  assert.match(updateSession, /hasPrivateAccess\(request\.cookies\.get\(PRIVATE_ACCESS_COOKIE\)\?\.value\)/);
  assert.match(updateSession, /searchParams\.set\(BOUNCE_PARAM, "1"\)/);
  assert.match(updateSession, /Aevia is in private launch\./);
  const middleware = readFileSync("middleware.ts", "utf8");
  // The terms-gate exemption survives, but only behind the access cookie.
  assert.match(middleware, /acceptTerms/);
  assert.match(middleware, /hasPrivateAccess/);
});

test("wiring: access route mints an httpOnly cookie and stays noindex", () => {
  const route = readFileSync("app/access/[token]/route.ts", "utf8");
  assert.match(route, /accessTokenMatches\(token\)/);
  assert.match(route, /httpOnly: true/);
  assert.match(route, /noindex, nofollow/);
  assert.match(route, /status: 404/);
});

test("wiring: the gate appears in no sitemap, robots or metadata source", () => {
  for (const file of ["app/sitemap.ts", "app/robots.ts", "app/manifest.ts"]) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /access\//, file);
  }
});
