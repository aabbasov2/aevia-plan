import assert from "node:assert/strict";
import test from "node:test";
import {
  buildStudentCodeEmail,
  hashStudentCode,
  normalizeUniversityEmail,
  studentCodeMatches,
  verifiedFields,
} from "./student-verification.ts";

test("university email gate accepts real institutions, rejects personal mail", () => {
  assert.equal(normalizeUniversityEmail(" Aziz@TalTech.ee "), "aziz@taltech.ee");
  assert.equal(normalizeUniversityEmail("a@ut.ee"), "a@ut.ee");
  assert.equal(normalizeUniversityEmail("a@tomorrow.university"), "a@tomorrow.university");
  assert.equal(normalizeUniversityEmail("a@student.ox.ac.uk"), "a@student.ox.ac.uk");
  assert.equal(normalizeUniversityEmail("a@uni-mannheim.de"), "a@uni-mannheim.de");
  assert.equal(normalizeUniversityEmail("a@gmail.com"), null);
  assert.equal(normalizeUniversityEmail("a@company.ee"), null);
  assert.equal(normalizeUniversityEmail("not-an-email"), null);
  assert.equal(normalizeUniversityEmail(42), null);
});

test("code hash matches only the right user, email and code", () => {
  const hash = hashStudentCode("u1", "a@ut.ee", "123456", "pepper");
  assert.equal(studentCodeMatches("u1", "a@ut.ee", "123456", hash, "pepper"), true);
  assert.equal(studentCodeMatches("u1", "a@ut.ee", "123457", hash, "pepper"), false);
  assert.equal(studentCodeMatches("u2", "a@ut.ee", "123456", hash, "pepper"), false);
  assert.equal(studentCodeMatches("u1", "b@ut.ee", "123456", hash, "pepper"), false);
  assert.equal(studentCodeMatches("u1", "a@ut.ee", "12345", hash, "pepper"), false);
  assert.equal(studentCodeMatches("u1", "a@ut.ee", "123456", null, "pepper"), false);
});

test("verification lasts 12 months, free semester 6, granted once", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  const first = verifiedFields({ free_semester_ends_at: null }, now);
  assert.equal(first.expires_at, "2027-12-30T00:00:00.000Z");
  assert.equal(first.free_semester_ends_at, "2027-06-30T00:00:00.000Z");
  const again = verifiedFields(
    { free_semester_ends_at: "2027-06-30T00:00:00.000Z" },
    new Date("2028-01-15T00:00:00Z"),
  );
  assert.equal(again.free_semester_ends_at, "2027-06-30T00:00:00.000Z");
});

test("code email carries the code and the never-auto-charge promise", () => {
  const email = buildStudentCodeEmail("654321");
  assert.match(email.subject, /654321/);
  assert.match(email.text, /never auto-charged/);
  assert.equal(email.from, "Aevia <noreply@aeviaplan.com>");
});
