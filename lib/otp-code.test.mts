import assert from "node:assert/strict";
import test from "node:test";
import { isValidOtpCode, normalizeOtpCode, otpSlotCount } from "./otp-code.ts";

test("OTP accepts Supabase 6-digit and 8-digit codes", () => {
  assert.equal(isValidOtpCode("123456"), true);
  assert.equal(isValidOtpCode("12345678"), true);
  assert.equal(isValidOtpCode("12345"), false);
  assert.equal(isValidOtpCode("123456789"), false);
});

test("OTP paste strips non-digits but never silently truncates (SEC-OTP-02)", () => {
  assert.equal(normalizeOtpCode("1234 5678"), "12345678");
  // Over-long input stays over-long and is rejected, not rewritten into
  // a different valid-length guess.
  assert.equal(normalizeOtpCode("123456789"), "123456789");
  assert.equal(isValidOtpCode(normalizeOtpCode("123456789")), false);
  assert.equal(otpSlotCount("123456"), 6);
  assert.equal(otpSlotCount("1234567"), 8);
});
