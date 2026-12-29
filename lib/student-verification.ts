import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { isUniversityEmail } from "./billing.ts";

// Student verification: prove control of a university inbox with a 6-digit
// code. The code itself is never stored — only an HMAC keyed by the
// service-role secret (server-only), so a leaked row cannot be brute-forced
// offline without that secret. Verification lasts 12 months; the free
// semester is the first 6 (granted once — re-verification never re-grants).

export const STUDENT_CODE_TTL_MS = 15 * 60 * 1000;
export const STUDENT_CODE_MAX_ATTEMPTS = 5;
export const STUDENT_CODE_RESEND_MS = 60 * 1000;

export function normalizeUniversityEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  if (!isUniversityEmail(email)) return null;
  return email;
}

export function institutionDomain(email: string): string {
  return email.split("@")[1] ?? "";
}

export function generateStudentCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashStudentCode(
  userId: string,
  email: string,
  code: string,
  pepper: string,
): string {
  return createHmac("sha256", pepper)
    .update(`aevia-student:${userId}:${email}:${code}`)
    .digest("hex");
}

export function studentCodeMatches(
  userId: string,
  email: string,
  code: string,
  expectedHash: string | null | undefined,
  pepper: string,
): boolean {
  if (!expectedHash || !/^\d{6}$/.test(code)) return false;
  const actual = Buffer.from(hashStudentCode(userId, email, code, pepper));
  const expected = Buffer.from(expectedHash);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function addMonths(from: Date, months: number): Date {
  const end = new Date(from);
  end.setUTCMonth(end.getUTCMonth() + months);
  return end;
}

export type StudentVerificationRow = {
  status: string;
  university_email: string;
  expires_at: string | null;
  free_semester_ends_at: string | null;
  code_hash: string | null;
  code_expires_at: string | null;
  code_attempts: number | null;
  code_sent_at: string | null;
};

/** Fields written on successful confirmation. Free semester granted once. */
export function verifiedFields(row: Pick<StudentVerificationRow, "free_semester_ends_at">, now = new Date()) {
  return {
    status: "verified",
    verified_at: now.toISOString(),
    expires_at: addMonths(now, 12).toISOString(),
    free_semester_ends_at: row.free_semester_ends_at ?? addMonths(now, 6).toISOString(),
    code_hash: null,
    code_expires_at: null,
    code_attempts: 0,
  };
}

export function buildStudentCodeEmail(code: string) {
  return {
    from: "Aevia <noreply@aeviaplan.com>",
    subject: `Your Aevia student verification code: ${code}`,
    text: [
      `Your Aevia student verification code is ${code}.`,
      "",
      "Enter it on the Membership page within 15 minutes. Your first student semester is free; after that it's €24 a semester and never auto-charged.",
      "",
      "Didn't request this? Ignore this email — nothing changes on your account.",
      "",
      "Aevia Plan · aeviaplan.com",
    ].join("\n"),
  };
}

export async function sendStudentCodeEmail(options: {
  to: string;
  code: string;
  apiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<boolean> {
  const apiKey = options.apiKey ?? process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  const email = buildStudentCodeEmail(options.code);
  try {
    const res = await (options.fetchFn ?? fetch)("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: email.from,
        to: [options.to],
        subject: email.subject,
        text: email.text,
        tags: [{ name: "category", value: "student-verification" }],
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}
