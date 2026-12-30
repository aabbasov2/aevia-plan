import assert from "node:assert/strict";
import test from "node:test";
process.env.ANALYTICS_CONSENT_SECRET = "test-secret-for-unit-tests";
const { mintConsentCookie, verifyConsentCookie, sameOrigin } = await import("./consent-cookie.ts");

test("minted cookie verifies; tampered/expired/garbage do not", () => {
  const now = Date.parse("2026-12-30T10:00:00Z");
  const cookie = mintConsentCookie(now);
  assert.ok(cookie);
  assert.equal(verifyConsentCookie(cookie, now), true);
  assert.equal(verifyConsentCookie(cookie!.replace("granted", "denied"), now), false);
  assert.equal(verifyConsentCookie(cookie!.slice(0, -2) + "xx", now), false);
  assert.equal(verifyConsentCookie(cookie, now + 400 * 86400000), false); // expired
  assert.equal(verifyConsentCookie("v2.granted.123.forged", now), false);
  assert.equal(verifyConsentCookie(null, now), false);
  assert.equal(verifyConsentCookie(undefined, now), false);
});
test("sameOrigin never throws on malformed Origin", () => {
  const req = (origin?: string) => new Request("https://aeviaplan.com/api/analytics/event", {
    method: "POST", headers: origin ? { origin } : {},
  });
  assert.equal(sameOrigin(req("https://aeviaplan.com")), true);
  assert.equal(sameOrigin(req("https://evil.example")), false);
  assert.equal(sameOrigin(req("not a url")), false);
  assert.equal(sameOrigin(req()), false);
});
