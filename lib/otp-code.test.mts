import assert from "node:assert/strict";
import test from "node:test";
import { isValidOtpCode, normalizeOtpCode, otpSlotCount } from "./otp-code.ts";

test("OTP accepts Supabase 6-digit and 8-digit codes", () => {
  assert.equal(isValidOtpCode("123456"), true);
  assert.equal(isValidOtpCode("12345678"), true);
  assert.equal(isValidOtpCode("12345"), false);
  assert.equal(isValidOtpCode("123456789"), false);
});

test("OTP paste normalizes without truncating an 8-digit code", () => {
  assert.equal(normalizeOtpCode("1234 5678"), "12345678");
  assert.equal(normalizeOtpCode("123456789"), "12345678");
  assert.equal(otpSlotCount("123456"), 6);
  assert.equal(otpSlotCount("1234567"), 8);
});
