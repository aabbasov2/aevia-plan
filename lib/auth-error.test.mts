import test from "node:test";
import assert from "node:assert/strict";
import { mapAuthError } from "./auth-error.ts";

test("signup disabled is named, not generic", () => {
  assert.match(
    mapAuthError({ code: "signup_disabled", message: "Signups not allowed for this instance" }, "fallback"),
    /temporarily disabled/,
  );
});
test("expired token maps to code message", () => {
  assert.match(mapAuthError({ message: "Token has expired" }, "fallback"), /wrong or has expired/);
});
test("unknown keeps fallback", () => {
  assert.equal(mapAuthError({ message: "nope" }, "fallback"), "fallback");
});
