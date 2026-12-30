import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  addMonths,
  buildStudentCodeEmail,
  canonicalStudentEmail,
  classifyUniversityEmail,
  hashStudentCode,
  isStudentVerifiedActive,
  isUniversityDomain,
  storedStudentEmailStillQualifies,
  normalizeUniversityEmail,
  resolveFreeUntil,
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

test("domain gate: every known bypass rejects (P0 #4)", () => {
  const rejects = [
    "a@fakeuniversity.com", // keyword substring
    "a@university.evil.com", // keyword as subdomain of attacker domain
    "a@evil-university.com",
    "a@myuniversity.edu.evil.com",
    "a@uni-fake.de", // registerable uni-* pattern
    "a@fh-fake.de", // registerable fh-* pattern
    "a@hs-fake.de",
    "a@tu-fake.de",
    "a@evilut.ee", // unanchored .ee suffix
    "a@nottaltech.ee",
    "a@fake-euas.ee",
    "a@aut.ee", // contains "ut.ee" as substring, is not ut.ee
    "a@xut.ee",
    "a@ut.ee.evil.com", // real domain as subdomain of attacker domain
    "a@taltech.ee.evil.ee",
    "a@fake.university", // .university is an open TLD
    "a@tomorrow.university.evil.com",
    "a@hochschule-fake.de",
    "a@universitaet-fake.de",
    "a@ac.uk", // bare academic SLD is not an institution
    "a@edu",
    "a@fake.edu.com",
    "a@edu.evil.com",
    "a@gmail.com",
    "a@company.ee",
    "a@student.company.com",
  ];
  for (const email of rejects) {
    assert.equal(normalizeUniversityEmail(email), null, email);
  }
});

test("domain gate: legitimate institutions accept, incl. subdomains", () => {
  const accepts = [
    "a@taltech.ee",
    "a@student.taltech.ee",
    "a@ut.ee",
    "a@stud.ut.ee",
    "a@tlu.ee",
    "a@euas.ee",
    "a@harvard.edu",
    "a@student.harvard.edu",
    "a@ox.ac.uk",
    "a@student.ox.ac.uk",
    "a@cam.ac.uk",
    "a@unimelb.edu.au",
    "a@student.unimelb.edu.au",
    "a@uw.edu.pl",
    "a@tum.de", // known false-reject before the explicit registry
    "a@student.tum.de",
    "a@lmu.de",
    "a@uni-mannheim.de",
    "a@fh-aachen.de",
    "a@tomorrow.university",
    "a@helsinki.fi",
    "a@aalto.fi",
    "a@kth.se",
    "a@uva.nl",
    "a@kuleuven.be",
    "a@ethz.ch",
    "a@sorbonne-universite.fr",
    "a@tcd.ie",
    "a@lu.lv",
    "a@vu.lt",
    "a@cuni.cz",
    "a@univie.ac.at",
  ];
  for (const email of accepts) {
    assert.equal(normalizeUniversityEmail(email), email, email);
  }
  assert.equal(isUniversityDomain("ut.ee"), true);
  assert.equal(isUniversityDomain("evilut.ee"), false);
});

test("malformed local parts and domains reject", () => {
  const rejects = [
    "..@ut.ee",
    "a..b@ut.ee",
    ".a@ut.ee",
    "a.@ut.ee",
    "+tag@ut.ee",
    "a+@ut.ee",
    "a b@ut.ee",
    "a@@ut.ee",
    "a@ut..ee",
    "a@-ut.ee",
    "a@ut-.ee",
    "a@ut.e",
    "a@ut",
    "@ut.ee",
    "a@",
    `${"a".repeat(65)}@ut.ee`,
  ];
  for (const email of rejects) {
    assert.equal(normalizeUniversityEmail(email), null, email);
  }
});

test("unlisted plausible institution gets manual-review fallback, personal mail does not", () => {
  const unlisted = classifyUniversityEmail("a@some-real-college.example.de");
  assert.equal(unlisted.ok, false);
  if (!unlisted.ok) {
    assert.equal(unlisted.reason, "not_university");
    assert.equal(unlisted.manualReview, true);
  }
  const personal = classifyUniversityEmail("a@gmail.com");
  assert.equal(personal.ok, false);
  if (!personal.ok) assert.equal(personal.manualReview, false);
  const malformed = classifyUniversityEmail("..@ut.ee");
  assert.equal(malformed.ok, false);
  if (!malformed.ok) assert.equal(malformed.manualReview, false);
});

test("canonical email strips plus-tags (one inbox, one free month), keeps dots", () => {
  assert.equal(canonicalStudentEmail("A+1@UT.ee"), "a@ut.ee");
  assert.equal(canonicalStudentEmail("a+promo+more@ut.ee"), "a@ut.ee");
  // Dots are kept: dot-insensitivity is not universal across institutions.
  assert.equal(canonicalStudentEmail("a.b@ut.ee"), "a.b@ut.ee");
  assert.notEqual(canonicalStudentEmail("a.b@ut.ee"), canonicalStudentEmail("ab@ut.ee"));
  const classified = classifyUniversityEmail("a+1@ut.ee");
  assert.equal(classified.ok, true);
  if (classified.ok) {
    assert.equal(classified.email, "a+1@ut.ee"); // delivery address preserved
    assert.equal(classified.normalizedEmail, "a@ut.ee"); // uniqueness key
  }
});

test("legacy null/garbage dates fail closed", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  assert.equal(isStudentVerifiedActive({ status: "verified", expires_at: null }, now), false);
  assert.equal(isStudentVerifiedActive({ status: "verified", expires_at: "garbage" }, now), false);
  assert.equal(
    isStudentVerifiedActive({ status: "verified", expires_at: "2099-01-01T00:00:00Z" }, now),
    true,
  );
  assert.equal(
    isStudentVerifiedActive({ status: "verified", expires_at: "2026-01-01T00:00:00Z" }, now),
    false,
  );
  assert.equal(
    isStudentVerifiedActive({ status: "pending", expires_at: "2099-01-01T00:00:00Z" }, now),
    false,
  );
  assert.equal(isStudentVerifiedActive(null, now), false);
  // Garbage free-period stamp counts as used, never as a fresh grant.
  const garbage = resolveFreeUntil("not-a-date", now);
  assert.equal(garbage.freeMonthUsed, true);
  assert.equal(garbage.freeMonthState, "used");
});

test("free month state: newly granted vs active vs already used", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  assert.deepEqual(resolveFreeUntil(null, now), {
    freeUntil: "2027-01-30T00:00:00.000Z",
    freeMonthUsed: false,
    freeMonthState: "newly_granted",
  });
  const active = resolveFreeUntil("2027-01-15T00:00:00.000Z", now);
  assert.equal(active.freeMonthUsed, false);
  assert.equal(active.freeMonthState, "active");
  const used = resolveFreeUntil("2026-06-01T00:00:00.000Z", now);
  assert.equal(used.freeMonthUsed, true);
  assert.equal(used.freeMonthState, "used");
  assert.equal(used.freeUntil, "2026-06-01T00:00:00.000Z");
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

test("verification lasts 12 months, free month 1, granted once", () => {
  const now = new Date("2026-12-30T00:00:00Z");
  const first = verifiedFields({ free_semester_ends_at: null }, now);
  assert.equal(first.expires_at, "2027-12-30T00:00:00.000Z");
  assert.equal(first.free_semester_ends_at, "2027-01-30T00:00:00.000Z");
  const again = verifiedFields(
    { free_semester_ends_at: "2027-01-30T00:00:00.000Z" },
    new Date("2028-01-15T00:00:00Z"),
  );
  assert.equal(again.free_semester_ends_at, "2027-01-30T00:00:00.000Z");
  // Month-end grant clamps: 31 Jan + 1 month = 28 Feb, not 3 Mar.
  const monthEnd = verifiedFields(
    { free_semester_ends_at: null },
    new Date("2027-01-31T00:00:00Z"),
  );
  assert.equal(monthEnd.free_semester_ends_at, "2027-02-28T00:00:00.000Z");
});

test("code email: no code in subject, copy branches on free month used", () => {
  const fresh = buildStudentCodeEmail("654321");
  assert.doesNotMatch(fresh.subject, /654321/);
  assert.match(fresh.text, /654321/);
  assert.match(fresh.text, /never auto-charged/);
  assert.match(fresh.text, /first student month is free/);
  assert.doesNotMatch(fresh.text, /semester is free/);
  assert.equal(fresh.from, "Aevia <noreply@aeviaplan.com>");

  const returning = buildStudentCodeEmail("654321", { freeMonthUsed: true });
  assert.doesNotMatch(returning.text, /first student month is free/);
  assert.match(returning.text, /already been used/);
  assert.match(returning.text, /€24 a semester and never auto-charged/);
});

test("addMonths clamps month-end: semester/verification never roll into next month", () => {
  assert.equal(addMonths(new Date("2026-08-31T12:00:00Z"), 6).toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(addMonths(new Date("2026-08-30T12:00:00Z"), 6).toISOString(), "2027-02-28T12:00:00.000Z");
  assert.equal(addMonths(new Date("2028-02-29T12:00:00Z"), 12).toISOString(), "2029-02-28T12:00:00.000Z");
  assert.equal(addMonths(new Date("2026-12-30T12:00:00Z"), 6).toISOString(), "2027-06-30T12:00:00.000Z");
  assert.equal(addMonths(new Date("2027-01-31T12:00:00Z"), 6).toISOString(), "2027-07-31T12:00:00.000Z");
});

test("route + migration enforce atomic OTP, uniqueness and tombstone (source guard)", () => {
  const route = readFileSync(
    new URL("../app/api/student/verification/route.ts", import.meta.url),
    "utf8",
  );
  // Route delegates state transitions to the atomic RPCs and fails closed.
  assert.match(route, /student_start_code/);
  assert.match(route, /student_confirm_code/);
  assert.match(route, /freeMonthUsed/);
  assert.match(route, /freeMonthState/);
  assert.match(route, /manualReview/);
  // No non-atomic attempt increment or unconditional verify update remains.
  assert.doesNotMatch(route, /code_attempts: \(existing/);
  assert.doesNotMatch(route, /verifiedFields\(existing/);

  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202612300003_student_gate_hardening.sql",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(migration, /create unique index[\s\S]*normalized_email[\s\S]*status = 'verified'/);
  assert.match(migration, /student_free_month_claims/);
  assert.match(migration, /student_code_sends/);
  // Resend preserves attempts; confirm is conditional on hash+email+pending.
  assert.match(migration, /attempts_in_window >= 15/);
  assert.match(migration, /code_hash = p_code_hash/);
  assert.match(migration, /university_email = p_email/);
  // Legacy backfill + duplicate demotion precede the unique index.
  assert.ok(
    migration.indexOf("interval '12 months'") <
      migration.indexOf("create unique index"),
  );
  assert.ok(
    migration.indexOf("row_number() over") <
      migration.indexOf("create unique index"),
  );
  // RPCs are service-role only.
  assert.match(migration, /grant execute on function public\.student_start_code[\s\S]*to service_role/);
  assert.match(migration, /grant execute on function public\.student_confirm_code[\s\S]*to service_role/);
});

test("H1: universal .ac.<cc>/.edu.<cc> bypass class rejects, restricted SLDs accept", () => {
  // Adversarial QA corpus: open ccTLDs where edu.<cc>/ac.<cc> is just a
  // registerable label — whoever holds it mints unlimited inboxes.
  const rejects = [
    "a@fake.edu.de", "a@fake.ac.de", "a@fake.edu.ee", "a@fake.ac.ee",
    "a@tmk.edu.ee", "a@fake.edu.io", "a@fake.ac.ai", "a@fake.edu.me",
    "a@fake.ac.gg", "a@fake.edu.dk", "a@fake.ac.fi", "a@fake.edu.nl",
    "a@fake.edu.zz", "a@fake.ac.zz", "a@student.fake.edu.de",
    "a@fake.edu.com", "a@fake.ac.com",
  ];
  for (const email of rejects) {
    assert.equal(normalizeUniversityEmail(email), null, email);
    // Rejected domains still offer manual review (may be unlisted real).
    const classified = classifyUniversityEmail(email);
    assert.equal(classified.ok, false, email);
  }
  // Registry-restricted academic SLDs accept, incl. deep subdomains.
  const accepts = [
    "a@ox.ac.uk", "a@student.ox.ac.uk", "a@unimelb.edu.au",
    "a@uw.edu.pl", "a@auckland.ac.nz", "a@nus.edu.sg", "a@u-tokyo.ac.jp",
    "a@hku.edu.hk", "a@snu.ac.kr", "a@ntu.edu.tw", "a@iitb.ac.in",
    "a@usp.edu.br", "a@unam.edu.mx", "a@uct.ac.za", "a@uba.edu.ar",
    "a@unal.edu.co", "a@huji.ac.il", "a@cu.edu.eg", "a@chula.ac.th",
    "a@um.edu.my", "a@up.edu.ph", "a@ui.ac.id", "a@vnu.edu.vn",
    "a@uaeu.ac.ae", "a@ksu.edu.sa", "a@metu.edu.tr", "a@ut.ac.ir",
    "a@univie.ac.at", "a@pku.edu.cn", "a@mit.edu",
  ];
  for (const email of accepts) {
    assert.equal(normalizeUniversityEmail(email), email, email);
  }
  // Bare SLD itself is never an institution.
  assert.equal(normalizeUniversityEmail("a@ac.uk"), null);
  assert.equal(normalizeUniversityEmail("a@edu.au"), null);
});

test("H2: stored legacy fake-domain email no longer qualifies", () => {
  assert.equal(storedStudentEmailStillQualifies("a@fakeuniversity.com"), false);
  assert.equal(storedStudentEmailStillQualifies("a@fake.edu.de"), false);
  assert.equal(storedStudentEmailStillQualifies("a@gmail.com"), false);
  assert.equal(storedStudentEmailStillQualifies(null), false);
  assert.equal(storedStudentEmailStillQualifies(undefined), false);
  assert.equal(storedStudentEmailStillQualifies("a@ut.ee"), true);
  assert.equal(storedStudentEmailStillQualifies("a@student.ox.ac.uk"), true);
});

test("H2/H8 migration: fake-domain demotion + expiry-aware email_taken (source guard)", () => {
  const migration = readFileSync(
    new URL(
      "../supabase/migrations/202612300003_student_gate_hardening.sql",
      import.meta.url,
    ),
    "utf8",
  );
  // Demotion mirrors the code lists and runs before claim seeding.
  assert.match(migration, /legacy fake-domain demotion/i);
  assert.match(migration, /'taltech\.ee'/);
  assert.match(migration, /ac\\\.uk/);
  assert.ok(
    migration.indexOf("legacy fake-domain demotion") <
      migration.indexOf("insert into public.student_free_month_claims"),
  );
  // email_taken blocks only on ACTIVE verified rows; expired holders
  // are demoted on touch in both RPCs (inbox takeover after expiry).
  const activeChecks = migration.match(/expires_at is not null and expires_at > p_now/g) ?? [];
  assert.ok(activeChecks.length >= 2, "start+confirm active-verified checks");
  const demotions = migration.match(/set status = 'expired', code_hash = null, code_expires_at = null\s+where status = 'verified'\s+and normalized_email = p_normalized_email/g) ?? [];
  assert.equal(demotions.length, 2, "start+confirm demote expired inbox holders");
  // Unique index semantics preserved for active verified rows.
  assert.match(migration, /create unique index[\s\S]*where status = 'verified'/);
});
