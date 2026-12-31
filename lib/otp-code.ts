export const OTP_MIN_LENGTH = 6;
export const OTP_MAX_LENGTH = 8;

export function normalizeOtpCode(value: string): string {
  // Strip non-digits only — never truncate (SEC-OTP-02). Silent
  // truncation turned a pasted over-long code into a *different*
  // valid-length guess ("123456789" -> "12345678"); an over-long value
  // must stay over-long so isValidOtpCode rejects it and the user sees
  // a length error. The input field's maxLength={OTP_MAX_LENGTH} caps
  // typing/paste visibly in the browser; this helper does not rewrite.
  return value.replace(/\D/g, "");
}

export function isValidOtpCode(value: string): boolean {
  return /^\d{6,8}$/.test(value);
}

export function otpSlotCount(value: string): number {
  return value.length > OTP_MIN_LENGTH ? OTP_MAX_LENGTH : OTP_MIN_LENGTH;
}
