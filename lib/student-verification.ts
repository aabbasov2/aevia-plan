import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

// Student verification: prove control of a university inbox with a 6-digit
// code. The code itself is never stored — only an HMAC keyed by the
// service-role secret (server-only), so a leaked row cannot be brute-forced
// offline without that secret. Verification lasts 12 months; the free
// period is the first calendar month (granted once per verified student —
// re-verification never re-grants; Aziz, 30 Dec 2026, shortened from
// six months). The DB column keeps its historical name
// free_semester_ends_at; it now stores the free month's end for new grants,
// while older grants keep the end date they were promised.
//
// Domain gate (P0 #4, fixed 30 Dec 2026; H1 tightened same day after
// adversarial QA): anchored allowlist only. A domain qualifies iff it is,
// or is a subdomain of, (a) a genuinely restricted academic namespace —
// .edu, or one of the explicit registry-controlled ccSLDs in
// RESTRICTED_ACADEMIC_SLDS below — or (b) an explicit institution domain
// in KNOWN_INSTITUTION_DOMAINS below. The earlier universal .ac.<cc> /
// .edu.<cc> rule was a bypass: most ccTLDs (.de, .ee, .io, .ai, .zz…)
// have no restricted academic second level, so whoever registers
// edu.<cc> there mints unlimited "university" inboxes. Substring/keyword
// matching is banned: fakeuniversity.com, university.evil.com,
// uni-fake.de, fh-fake.de, evilut.ee, nottaltech.ee, fake-euas.ee and
// aut.ee must all reject — anyone can register those.
// Unlisted real institutions (the long tail) get a manual-review fallback:
// the API returns manualReview:true and copy pointing at hello@aeviaplan.com
// with proof of enrolment, instead of silently widening the gate. A
// manually verified institution MUST be added to KNOWN_INSTITUTION_DOMAINS
// (and the mirror list in migration 202612300003) before/with granting:
// entitlement points re-validate the stored domain against this gate
// (H2), so an unlisted manual grant would resolve to Free / be blocked
// at checkout.

export const STUDENT_CODE_TTL_MS = 15 * 60 * 1000;
export const STUDENT_CODE_MAX_ATTEMPTS = 5; // wrong guesses per code
export const STUDENT_CODE_RESEND_MS = 60 * 1000;
export const STUDENT_FREE_MONTHS = 1;
// Attempt/send budgets. These mirror the literals in migration
// 202612300003_student_gate_hardening.sql — change both together.
// Resending a code never resets either budget: attempts are capped per
// rolling 24h window per account, sends per hour/day per account AND per
// target inbox (across accounts, so many accounts cannot bomb one inbox).
export const STUDENT_ATTEMPT_WINDOW_MS = 24 * 60 * 60 * 1000;
export const STUDENT_MAX_ATTEMPTS_PER_WINDOW = 15;
export const STUDENT_MAX_SENDS_PER_ACCOUNT_HOUR = 5;
export const STUDENT_MAX_SENDS_PER_ACCOUNT_DAY = 10;
export const STUDENT_MAX_SENDS_PER_TARGET_HOUR = 3;
export const STUDENT_MAX_SENDS_PER_TARGET_DAY = 5;
export const STUDENT_MANUAL_REVIEW_EMAIL = "hello@aeviaplan.com";

/**
 * Explicit institution domains (exact domain or any subdomain of it).
 * Additions must be verified as the institution's real mail domain —
 * never add a pattern. Academic-SLD domains (.edu/.ac.uk/.edu.au/…)
 * do not need listing; they are covered by the anchored rule below.
 */
export const KNOWN_INSTITUTION_DOMAINS: ReadonlySet<string> = new Set([
  // Estonia (no academic SLD; every HE institution listed explicitly)
  "taltech.ee", "ut.ee", "tlu.ee", "ttu.ee", "tktk.ee", "euas.ee",
  "emu.ee", "ebs.ee", "artun.ee", "euroakadeemia.ee", "eek.ee",
  "ttk.ee", "eava.ee", "sisekaitse.ee", "eamt.ee", "pallasart.ee",
  "nooruse.ee", "lennuakadeemia.ee", "kaitseakadeemia.ee",
  // Aziz's university — .university is an open TLD, so only this exact
  // domain qualifies, never *.university in general.
  "tomorrow.university",
  // Germany (uni-*/fh-* patterns are registerable by anyone — explicit only)
  "tum.de", "lmu.de", "hu-berlin.de", "fu-berlin.de", "tu-berlin.de",
  "rwth-aachen.de", "uni-heidelberg.de", "uni-freiburg.de",
  "uni-tuebingen.de", "uni-goettingen.de", "uni-bonn.de", "uni-koeln.de",
  "uni-muenster.de", "uni-hamburg.de", "uni-bremen.de", "uni-stuttgart.de",
  "uni-mannheim.de", "uni-frankfurt.de", "uni-mainz.de", "uni-wuerzburg.de",
  "fau.de", "uni-regensburg.de", "uni-passau.de", "uni-augsburg.de",
  "uni-bayreuth.de", "uni-konstanz.de", "uni-ulm.de", "uni-jena.de",
  "uni-leipzig.de", "tu-dresden.de", "tu-dortmund.de", "tu-darmstadt.de",
  "tu-braunschweig.de", "tu-clausthal.de", "tu-ilmenau.de", "htw-berlin.de",
  "hwr-berlin.de", "fh-aachen.de", "th-koeln.de", "haw-hamburg.de",
  "hs-mannheim.de", "hs-furtwangen.de", "hs-karlsruhe.de", "h-da.de",
  "fernuni-hagen.de", "uni-potsdam.de", "uni-kassel.de", "uni-siegen.de",
  "uni-bielefeld.de", "uni-duisburg-essen.de", "uni-due.de",
  "ruhr-uni-bochum.de", "tu-chemnitz.de", "uni-rostock.de",
  "uni-greifswald.de", "uni-kiel.de", "uni-luebeck.de", "hs-osnabrueck.de",
  "uni-osnabrueck.de", "uni-oldenburg.de", "uni-hannover.de",
  "tu-braunschweig.de", "hs-hannover.de", "uni-magdeburg.de", "ovgu.de",
  "uni-halle.de", "uni-erfurt.de", "bauhaus-uni-weimar.de",
  // Switzerland / Austria (ac.at is covered by the SLD rule)
  "ethz.ch", "epfl.ch", "uzh.ch", "unige.ch", "unil.ch", "unibe.ch",
  "unibas.ch", "unifr.ch", "unine.ch", "usi.ch", "unisg.ch", "zhaw.ch",
  "fhnw.ch", "hslu.ch", "bfh.ch", "ost.ch", "zhdk.ch",
  // Netherlands / Belgium / Luxembourg
  "uva.nl", "vu.nl", "uu.nl", "rug.nl", "leidenuniv.nl", "tudelft.nl",
  "tue.nl", "utwente.nl", "eur.nl", "maastrichtuniversity.nl", "ru.nl",
  "wur.nl", "ou.nl", "hva.nl", "fontys.nl", "han.nl", "avans.nl",
  "kuleuven.be", "ugent.be", "ulb.be", "vub.be", "uantwerpen.be",
  "uhasselt.be", "unamur.be", "uliege.be", "uclouvain.be", "umons.ac.be",
  "uni.lu",
  // France
  "sorbonne-universite.fr", "univ-paris1.fr", "u-paris.fr", "sciencespo.fr",
  "univ-lyon1.fr", "univ-lyon2.fr", "univ-lyon3.fr", "univ-grenoble-alpes.fr",
  "univ-amu.fr", "univ-montp3.fr", "umontpellier.fr", "univ-toulouse.fr",
  "univ-lille.fr", "univ-nantes.fr", "univ-rennes.fr", "u-bordeaux.fr",
  "unistra.fr", "univ-lorraine.fr", "univ-poitiers.fr", "univ-tours.fr",
  "unicaen.fr", "univ-orleans.fr", "univ-reims.fr", "u-picardie.fr",
  "univ-angers.fr", "univ-brest.fr", "univ-lemans.fr", "univ-savoie.fr",
  "univ-cotedazur.fr", "univ-avignon.fr", "univ-perp.fr", "u-bourgogne.fr",
  "univ-fcomte.fr", "univ-rouen.fr", "univ-lehavre.fr", "uvsq.fr",
  "universite-paris-saclay.fr", "cergy.fr", "univ-evry.fr", "u-pec.fr",
  "univ-paris13.fr", "univ-paris8.fr", "parisnanterre.fr",
  // Nordics
  "helsinki.fi", "aalto.fi", "utu.fi", "tuni.fi", "oulu.fi", "jyu.fi",
  "uef.fi", "abo.fi", "lut.fi", "uva.fi", "ulapland.fi", "univaasa.fi",
  "metropolia.fi", "haaga-helia.fi", "laurea.fi", "turkuamk.fi",
  "uu.se", "lu.se", "gu.se", "su.se", "kth.se", "chalmers.se", "liu.se",
  "umu.se", "oru.se", "lnu.se", "kau.se", "mau.se", "miun.se", "hv.se",
  "hb.se", "hkr.se", "hhs.se", "ltu.se", "bth.se", "hig.se", "du.se",
  "uio.no", "uib.no", "ntnu.no", "uit.no", "uis.no", "uia.no", "nmbu.no",
  "oslomet.no", "usn.no", "inn.no", "hvl.no", "nord.no", "mf.no",
  "ku.dk", "au.dk", "sdu.dk", "aau.dk", "dtu.dk", "cbs.dk", "ruc.dk",
  "itu.dk", "hi.is", "ru.is", "unak.is", "lbhi.is",
  // Ireland (ac.uk covers NI/GB)
  "tcd.ie", "ucd.ie", "ucc.ie", "universityofgalway.ie", "ul.ie", "dcu.ie",
  "maynoothuniversity.ie", "tudublin.ie", "mtu.ie", "atu.ie", "setu.ie",
  "tus.ie",
  // Iberia / Italy / Greece / Malta / Cyprus
  "uam.es", "ucm.es", "upm.es", "uv.es", "us.es", "ugr.es", "unizar.es",
  "upv.es", "uab.cat", "uvigo.gal", "usc.gal", "unavarra.es", "ehu.eus",
  "unirioja.es", "uclm.es", "usal.es", "uva.es", "unileon.es", "uniovi.es",
  "unican.es", "um.es", "ual.es", "uco.es", "ujaen.es", "uhu.es",
  "uma.es", "udg.edu", "urv.cat", "udl.cat", "uic.es", "deusto.es",
  "comillas.edu", "nebrija.es", "uax.es", "ufv.es", "uoc.edu",
  "ulisboa.pt", "up.pt", "uc.pt", "uminho.pt", "ua.pt", "unl.pt",
  "iscte-iul.pt", "uevora.pt", "ualg.pt", "utad.pt", "ubi.pt",
  "unibo.it", "uniroma1.it", "polimi.it", "unimi.it", "unipd.it",
  "unito.it", "unina.it", "unifi.it", "unipi.it", "unige.it", "uniba.it",
  "unict.it", "unipa.it", "unica.it", "uniss.it", "unitn.it", "unibs.it",
  "unipv.it", "unimib.it", "unive.it", "unimc.it", "unich.it", "unical.it",
  "unimol.it", "unibas.it", "unifg.it", "unirc.it", "univpm.it",
  "uoa.gr", "auth.gr", "upatras.gr", "uoc.gr", "uoi.gr", "duth.gr",
  "aegean.gr", "ionio.gr", "hua.gr", "ntua.gr", "aueb.gr", "unipi.gr",
  "um.edu.mt", "ucy.ac.cy", "cut.ac.cy", "unic.ac.cy", "euc.ac.cy",
  // Baltics / Central & Eastern Europe
  "lu.lv", "rtu.lv", "rsu.lv", "lbtu.lv", "du.lv", "via.lv", "turiba.lv",
  "vu.lt", "ktu.lt", "vdu.lt", "lsmu.lt", "mruni.eu", "vilniustech.lt",
  "ku.lt", "cuni.cz", "cvut.cz", "muni.cz", "vut.cz", "vsb.cz", "upol.cz",
  "zcu.cz", "ujep.cz", "uhk.cz", "osu.cz", "tul.cz", "mendelu.cz",
  "uniba.sk", "stuba.sk", "tuke.sk", "upjs.sk", "umb.sk", "truni.sk",
  "elte.hu", "bme.hu", "uni-corvinus.hu", "szte.hu", "unideb.hu", "pte.hu",
  "sze.hu", "uni-miskolc.hu", "uni-pannon.hu", "ceu.edu",
  "univ-ovidius.ro", "ubbcluj.ro", "unibuc.ro", "uaic.ro", "utcluj.ro",
  "upb.ro", "ase.ro", "uvt.ro", "ugal.ro", "unitbv.ro",
  "uni-sofia.bg", "tu-sofia.bg", "unwe.bg", "mu-sofia.bg",
  "unizg.hr", "unist.hr", "uniri.hr", "unios.hr", "unin.hr", "unipu.hr",
  "uni-lj.si", "um.si", "upr.si", "ung.si",
  "bg.ac.rs", "uns.ac.rs", "kg.ac.rs", "ni.ac.rs", "pr.ac.rs",
  "unibl.org", "unsa.ba", "unze.ba", "unmo.ba", "untz.ba",
  "ukim.edu.mk", "uklo.edu.mk", "ugd.edu.mk", "unite.edu.mk",
  "unitir.edu.al", "upt.al", "uamd.edu.al", "unishk.edu.al",
  "up.ac.me", "ucg.ac.me", "uni-pr.edu", "ubt-uni.net",
]);

const PERSONAL_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "outlook.com",
  "hotmail.com", "hotmail.co.uk", "live.com", "msn.com", "icloud.com",
  "me.com", "mac.com", "proton.me", "protonmail.com", "aol.com",
  "yandex.com", "yandex.ru", "mail.ru", "gmx.com", "gmx.de", "web.de",
  "t-online.de", "freenet.de", "zoho.com", "fastmail.com", "tutanota.com",
  "tuta.io", "hey.com", "qq.com", "163.com", "126.com", "naver.com",
  "daum.net", "hanmail.net", "mail.ee", "online.ee", "hot.ee",
]);

/**
 * Registry-controlled academic second-level domains ONLY (H1). Each entry
 * is a ccSLD whose registry restricts registration to recognised
 * educational institutions, so an institution label under it cannot be
 * minted by the public. This list is deliberately restrictive: a missing
 * namespace falls back to KNOWN_INSTITUTION_DOMAINS / manual review,
 * never to a pattern. Do NOT add a ccSLD without verifying the registry's
 * eligibility rules — open ccTLDs (.de/.ee/.io/.ai/.me/.gg/.dk/.fi/.nl…)
 * have no such restriction and edu.<cc>/ac.<cc> there is just a
 * registerable label (fake.edu.de, fake.ac.ee, fake.edu.zz must reject).
 * Mirrored in supabase/migrations/202612300003_student_gate_hardening.sql
 * (legacy-row demotion) — change both together.
 */
export const RESTRICTED_ACADEMIC_SLDS: ReadonlySet<string> = new Set([
  "ac.uk", "edu.au", "edu.pl", "ac.nz", "edu.sg", "ac.jp", "edu.hk",
  "ac.kr", "edu.tw", "ac.in", "edu.in", "edu.br", "edu.mx", "ac.za",
  "edu.ar", "edu.co", "ac.il", "edu.eg", "ac.th", "edu.my", "edu.ph",
  "ac.id", "edu.vn", "ac.ae", "edu.sa", "edu.tr", "ac.ir", "edu.pk",
  "edu.bd", "ac.lk", "edu.np", "edu.ng", "ac.ke", "edu.gh", "edu.pe",
  "edu.cl", "edu.uy", "ac.cr", "edu.pa", "edu.do", "edu.gt", "edu.hn",
  "edu.sv", "edu.ni", "edu.py", "edu.bo", "edu.ec", "ac.fj", "edu.pg",
  // Also registry-restricted to institutions: Austrian universities
  // (ac.at) and Chinese educational institutions (edu.cn, CERNET-administered).
  "ac.at", "edu.cn",
]);

/**
 * Anchored academic-namespace rule: .edu, or an institution label under
 * an explicit RESTRICTED_ACADEMIC_SLDS entry (a@ac.uk itself is not an
 * institution; a@ox.ac.uk / a@student.ox.ac.uk are).
 */
export function isAcademicNamespaceDomain(domain: string): boolean {
  const labels = domain.split(".");
  if (labels.length >= 2 && labels[labels.length - 1] === "edu") return true;
  if (labels.length >= 3) {
    const sld = `${labels[labels.length - 2]}.${labels[labels.length - 1]}`;
    if (RESTRICTED_ACADEMIC_SLDS.has(sld)) return true;
  }
  return false;
}

/**
 * H2 re-validation for a STORED university_email at entitlement points
 * (api-guard plan resolution, billing status, student checkout): a row
 * verified under an older, wider gate (fakeuniversity.com, fake.edu.de…)
 * must not keep granting Student. True iff the stored address still
 * passes today's full gate.
 */
export function storedStudentEmailStillQualifies(
  email: string | null | undefined,
): boolean {
  return classifyUniversityEmail(email).ok;
}

export function isUniversityDomain(domain: string): boolean {
  if (!domain || domain.length > 253) return false;
  if (isAcademicNamespaceDomain(domain)) return true;
  // Exact known domain or a subdomain of one — never a suffix substring:
  // evilut.ee does not end with ".ut.ee", student.ut.ee does.
  for (const known of KNOWN_INSTITUTION_DOMAINS) {
    if (domain === known || domain.endsWith(`.${known}`)) return true;
  }
  return false;
}

function isValidLocalPart(local: string): boolean {
  if (!local || local.length > 64) return false;
  if (local.startsWith(".") || local.endsWith(".") || local.includes("..")) return false;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return false;
  // Plus-addressing needs a real base and a real tag: "+tag@ut.ee" and
  // "a+@ut.ee" are not deliverable mailboxes.
  const plus = local.indexOf("+");
  if (plus === 0 || plus === local.length - 1) return false;
  return true;
}

function isValidDomain(domain: string): boolean {
  if (!domain || domain.length > 253 || !domain.includes(".")) return false;
  const labels = domain.split(".");
  if (!/^[a-z]{2,}$/.test(labels[labels.length - 1])) return false;
  return labels.every(
    (label) =>
      label.length >= 1 &&
      label.length <= 63 &&
      /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(label),
  );
}

export type UniversityEmailClassification =
  | { ok: true; email: string; normalizedEmail: string; domain: string }
  | { ok: false; reason: "invalid" | "not_university"; manualReview: boolean };

export function classifyUniversityEmail(raw: unknown): UniversityEmailClassification {
  if (typeof raw !== "string") return { ok: false, reason: "invalid", manualReview: false };
  const email = raw.trim().toLowerCase();
  const parts = email.split("@");
  if (email.length > 254 || parts.length !== 2) {
    return { ok: false, reason: "invalid", manualReview: false };
  }
  const [local, domain] = parts;
  if (!isValidLocalPart(local) || !isValidDomain(domain)) {
    return { ok: false, reason: "invalid", manualReview: false };
  }
  if (!isUniversityDomain(domain)) {
    // A syntactically valid, non-personal domain may be a real institution
    // we have not listed yet — offer manual review instead of a dead end.
    // Personal mailboxes never qualify, manually or otherwise.
    const personal =
      PERSONAL_MAIL_DOMAINS.has(domain) ||
      [...PERSONAL_MAIL_DOMAINS].some((d) => domain.endsWith(`.${d}`));
    return { ok: false, reason: "not_university", manualReview: !personal };
  }
  return { ok: true, email, normalizedEmail: canonicalStudentEmail(email), domain };
}

export function normalizeUniversityEmail(raw: unknown): string | null {
  const result = classifyUniversityEmail(raw);
  return result.ok ? result.email : null;
}

/**
 * Canonical form for uniqueness / free-month claims: lowercased, plus-tag
 * stripped (a+1@ut.ee and a+2@ut.ee are one inbox). Dots are NOT stripped:
 * dot-insensitivity is a Gmail/Google-Workspace behaviour, not universal —
 * at institutions where a.b@ and ab@ are different mailboxes, stripping
 * would merge two students. Plus-tags are stripped because sub-addressing
 * is near-universally same-mailbox, and keeping them would let one inbox
 * mint unlimited free months.
 */
export function canonicalStudentEmail(email: string): string {
  const [local, domain] = email.trim().toLowerCase().split("@");
  return `${local.split("+")[0]}@${domain}`;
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
  // Clamp to the target month's last day: raw setUTCMonth rolls 31 Aug + 6
  // months to 3 Mar, silently stretching a semester by days.
  const end = new Date(from);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const lastDay = new Date(
    Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
  ).getUTCDate();
  end.setUTCDate(Math.min(day, lastDay));
  return end;
}

export type StudentVerificationRow = {
  status: string;
  university_email: string;
  normalized_email?: string | null;
  expires_at: string | null;
  free_semester_ends_at: string | null;
  code_hash: string | null;
  code_expires_at: string | null;
  code_attempts: number | null;
  code_sent_at: string | null;
};

/** Parse an ISO date, or null for null/garbage. Legacy rows fail closed. */
export function parseStudentDate(iso: string | null | undefined): Date | null {
  if (!iso || typeof iso !== "string") return null;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? new Date(time) : null;
}

/**
 * Verified AND unexpired. Null/garbage expiry is NOT verified forever —
 * it fails closed (legacy rows are backfilled in migration 202612300003;
 * anything still null afterwards must re-verify).
 */
export function isStudentVerifiedActive(
  row: Pick<StudentVerificationRow, "status" | "expires_at"> | null | undefined,
  now = new Date(),
): boolean {
  if (!row || row.status !== "verified") return false;
  const expires = parseStudentDate(row.expires_at);
  return expires !== null && expires.getTime() > now.getTime();
}

export type FreeMonthState = "newly_granted" | "active" | "used";

/**
 * Resolve the free-month end for a confirmation. A previously granted
 * period (valid date) is preserved; a garbage legacy value counts as
 * already used, never as a fresh grant. Only a genuinely absent grant
 * mints a new free month. The DB claim table (migration 202612300003)
 * additionally stops a *different* account / deleted-and-rejoined account
 * with the same inbox from minting again — this helper is the per-row half.
 */
export function resolveFreeUntil(
  existingFreeUntil: string | null | undefined,
  now = new Date(),
): { freeUntil: string; freeMonthUsed: boolean; freeMonthState: FreeMonthState } {
  if (existingFreeUntil != null) {
    const parsed = parseStudentDate(existingFreeUntil);
    if (parsed) {
      const active = parsed.getTime() > now.getTime();
      return {
        freeUntil: parsed.toISOString(),
        freeMonthUsed: !active,
        freeMonthState: active ? "active" : "used",
      };
    }
    // Garbage legacy date: fail closed — free month treated as spent.
    return { freeUntil: now.toISOString(), freeMonthUsed: true, freeMonthState: "used" };
  }
  return {
    freeUntil: addMonths(now, STUDENT_FREE_MONTHS).toISOString(),
    freeMonthUsed: false,
    freeMonthState: "newly_granted",
  };
}

/** Fields written on successful confirmation. Free month granted once. */
export function verifiedFields(row: Pick<StudentVerificationRow, "free_semester_ends_at">, now = new Date()) {
  return {
    status: "verified",
    verified_at: now.toISOString(),
    expires_at: addMonths(now, 12).toISOString(),
    free_semester_ends_at: resolveFreeUntil(row.free_semester_ends_at, now).freeUntil,
    code_hash: null,
    code_expires_at: null,
    code_attempts: 0,
  };
}

export function buildStudentCodeEmail(
  code: string,
  options: { freeMonthUsed?: boolean } = {},
) {
  // No code in the subject: lock-screen/notification previews leak it.
  // Copy branches on freeMonthUsed so a returning student is never
  // promised a free month that will not be granted.
  const offer = options.freeMonthUsed
    ? "Your free student month has already been used, so verifying will not start another one. After verification it's €24 a semester and never auto-charged — you actively choose to continue or stay on Free."
    : "Your first student month is free; after that it's €24 a semester and never auto-charged. If you do nothing, you drop to Free.";
  return {
    from: "Aevia <noreply@aeviaplan.com>",
    subject: "Your Aevia student verification code",
    text: [
      `Your Aevia student verification code is ${code}.`,
      "",
      `Enter it on the Membership page within 15 minutes. ${offer}`,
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
  freeMonthUsed?: boolean;
  apiKey?: string;
  fetchFn?: typeof fetch;
}): Promise<boolean> {
  const apiKey = options.apiKey ?? process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  const email = buildStudentCodeEmail(options.code, {
    freeMonthUsed: options.freeMonthUsed,
  });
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
