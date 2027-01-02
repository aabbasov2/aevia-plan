import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { BOUNCE_PARAM, bounceTarget, checkoutOpen, showsBounceNotice, signupsOpen } from "./launch-gate.ts";

// Public side of the private-launch gate (Aziz, 2 Jan 2027).

test("signup and checkout are closed while the gate is on", () => {
  assert.equal(signupsOpen(), false);
  assert.equal(checkoutOpen(), false);
});

test("the bounce notice shows only on a bounced visit", () => {
  assert.equal(bounceTarget(), "/?bounced=1");
  assert.equal(showsBounceNotice(new URLSearchParams("bounced=1")), true);
  assert.equal(showsBounceNotice(new URLSearchParams("")), false);
  assert.equal(showsBounceNotice(new URLSearchParams("bounced=0")), false);
  assert.equal(showsBounceNotice(new URLSearchParams("bounced=true")), false);
  assert.equal(showsBounceNotice(new URLSearchParams("utm_source=x")), false);
  assert.equal(BOUNCE_PARAM, "bounced");
});

test("wiring: checkout refuses before auth while closed", () => {
  const route = readFileSync("app/api/billing/checkout/route.ts", "utf8");
  assert.match(route, /if \(!checkoutOpen\(\)\)/);
  assert.match(route, /status: 410/);
  assert.ok(
    route.indexOf("checkoutOpen()") < route.indexOf("requireApiUser(request"),
    "the closed check must run before the auth guard",
  );
});

test("wiring: signup renders the closed state, form unreachable", () => {
  const page = readFileSync("app/signup/page.tsx", "utf8");
  assert.match(page, /Signups are closed — for now/);
  assert.match(page, /if \(!signupsOpen\(\)\)/);
  assert.match(page, /AcceptTermsGate/);
  // The closed return must come before the legacy form steps render.
  assert.ok(page.indexOf("SignupClosed") < page.indexOf('step === "code"'));
});

test("wiring: landing + pricing point at the waitlist, not signup/checkout", () => {
  const home = readFileSync("app/page.tsx", "utf8");
  assert.match(home, /id="waitlist"/);
  assert.match(home, /Aevia is opening soon\./);
  assert.match(home, /You’re early — Aevia is in private launch/);
  assert.equal((home.match(/href="#waitlist"/g) ?? []).length, 2, "header + hero CTAs anchor to the section");
  assert.doesNotMatch(home, /Create account/);
  assert.doesNotMatch(home, /Start planning/);
  const pricing = readFileSync("app/pricing/page.tsx", "utf8");
  assert.equal((pricing.match(/"Join the waitlist"/g) ?? []).length, 3, "one CTA per plan");
  assert.match(pricing, /href="\/#waitlist"/);
});
