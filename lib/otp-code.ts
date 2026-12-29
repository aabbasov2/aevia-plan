export const OTP_MIN_LENGTH = 6;
export const OTP_MAX_LENGTH = 8;

export function normalizeOtpCode(value: string): string {
  return value.replace(/\D/g, "").slice(0, OTP_MAX_LENGTH);
}

export function isValidOtpCode(value: string): boolean {
  return /^\d{6,8}$/.test(value);
}

export function otpSlotCount(value: string): number {
  return value.length > OTP_MIN_LENGTH ? OTP_MAX_LENGTH : OTP_MIN_LENGTH;
}
