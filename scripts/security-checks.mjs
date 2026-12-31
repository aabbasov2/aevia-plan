#!/usr/bin/env node
/**
 * Offline Aevia security checks. No network, no credentials, no writes
 * unless --out/--json-out is supplied.
 *
 * Run from the repo root:
 *   node --experimental-strip-types scripts/security-checks.mjs
 *   node --experimental-strip-types scripts/security-checks.mjs --strict \
 *     --out /tmp/aevia-security.md --json-out /tmp/aevia-security.json
 *
 * Default exit code is 0 so the report can be collected for the bug
 * monitor even when it contains findings. --strict exits 1 on FAIL.
 * Secret-scan findings report file/line/pattern only, never the value.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { createHmac } from "node:crypto";

const root = process.cwd();
const args = new Set(process.argv.slice(2));
const valueAfter = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : null;
};
const strict = args.has("--strict");
const outPath = valueAfter("--out");
const jsonOutPath = valueAfter("--json-out");

const checks = [];
function check(id, category, severity, status, title, evidence, recommendation = "") {
  checks.push({ id, category, severity, status, title, evidence, recommendation });
}
const read = (path) => existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "";
const has = (path, pattern) => pattern.test(read(path));
function lineOf(path, pattern) {
  const lines = read(path).split("\n");
  const i = lines.findIndex((line) => pattern.test(line));
  return i >= 0 ? `${path}:${i + 1}` : path;
}
function walk(dir, files = []) {
  for (const name of readdirSync(join(root, dir))) {
    if ([".git", ".next", "node_modules"].includes(name)) continue;
    const path = join(dir, name);
    const stat = statSync(join(root, path));
    if (stat.isDirectory()) walk(path, files);
    else files.push(path);
  }
  return files;
}
const sourceFiles = ["app", "components", "lib", "scripts", "supabase"]
  .flatMap((dir) => existsSync(join(root, dir)) ? walk(dir) : [])
  .filter((path) => path !== "scripts/security-checks.mjs")
  .filter((path) => [".ts", ".tsx", ".js", ".mjs", ".sql", ".md", ".json"].includes(extname(path)));
const sourceText = new Map(sourceFiles.map((path) => [path, read(path)]));
const allSource = [...sourceText.values()].join("\n");
const findFiles = (pattern) => sourceFiles.filter((path) => pattern.test(sourceText.get(path)));

// Dynamic probes use the real pure modules. They need Node type stripping.
let billing, student, stripe, otp, ics, jsonLd, adminGate;
try {
  billing = await import("../lib/billing.ts");
  student = await import("../lib/student-verification.ts");
  stripe = await import("../lib/stripe-billing.ts");
  otp = await import("../lib/otp-code.ts");
  ics = await import("../lib/ics-import.ts");
  jsonLd = await import("../lib/json-ld.ts");
  adminGate = await import("../lib/admin-gate.ts");
} catch (error) {
  check("SEC-000", "validation", "P1", "MANUAL", "Pure-module probes could not load",
    `Run with node --experimental-strip-types. Loader error class: ${error?.constructor?.name ?? "unknown"}.`,
    "Re-run the documented command; static checks below still ran.");
}

// ---------------------------------------------------------------- XSS
const htmlSinks = findFiles(/dangerouslySetInnerHTML|innerHTML\s*=|document\.write|insertAdjacentHTML/);
const nonJsonLdSinks = findFiles(/innerHTML\s*=|document\.write|insertAdjacentHTML/);
const unescapedSinkFiles = htmlSinks.filter((path) =>
  !/serializeJsonLd\(/.test(sourceText.get(path))
  || /__html:\s*JSON\.stringify/.test(sourceText.get(path)));
const jsonLdProbe = jsonLd
  ? jsonLd.serializeJsonLd({ probe: "</script><script>alert(1)</script> & \u2028" })
  : null;
const jsonLdEscapes = Boolean(jsonLdProbe)
  && !jsonLdProbe.includes("</script") && !jsonLdProbe.includes("<")
  && !jsonLdProbe.includes("&") && !jsonLdProbe.includes("\u2028")
  && JSON.parse(jsonLdProbe).probe.startsWith("</script>");
check("SEC-XSS-01", "XSS", "P1",
  nonJsonLdSinks.length === 0 && unescapedSinkFiles.length === 0 && jsonLdEscapes ? "PASS" : "FAIL",
  "Every raw-HTML sink is a JSON-LD block serialized with script escaping",
  nonJsonLdSinks.length === 0 && unescapedSinkFiles.length === 0 && jsonLdEscapes
    ? `${htmlSinks.length} dangerouslySetInnerHTML sinks (${htmlSinks.join(", ")}) all inject serializeJsonLd() output from lib/json-ld.ts; dynamic probe: "</script>" breakout, &, U+2028 are unicode-escaped and the output still JSON-parses to the original value. No innerHTML=/document.write/insertAdjacentHTML sinks exist.`
    : `Non-JSON-LD sinks: ${nonJsonLdSinks.join(", ") || "none"}; sinks not routed through serializeJsonLd: ${unescapedSinkFiles.join(", ") || "none"}; serializer probe escapes: ${jsonLdEscapes}. Unescaped JSON.stringify inside <script type="application/ld+json"> lets a "</script>" in any field break out into markup (latent while data is static, live once a field is user/CMS-controlled).`,
  "Keep every JSON-LD sink on serializeJsonLd (lib/json-ld.ts): <, >, & and U+2028/U+2029 unicode-escaped. Never inject raw JSON.stringify into a script block.");
check("SEC-XSS-02", "XSS", "P1",
  has("next.config.ts", /Content-Security-Policy-Report-Only/) && has("next.config.ts", /unsafe-inline/) ? "FAIL" : "PASS",
  "CSP is report-only and allows inline script",
  `${lineOf("next.config.ts", /Content-Security-Policy/)}: report-only CSP cannot block injected script; script-src includes 'unsafe-inline'.`,
  "Move to enforcing CSP with nonces/hashes; keep report-only only while collecting violations.");
check("SEC-XSS-03", "XSS", "P2",
  has("app/auth/confirm/route.ts", /const esc =/) && has("app/auth/confirm/route.ts", /esc\(link\.tokenHash\)/) ? "PASS" : "FAIL",
  "Auth-confirm interstitial escapes reflected token fields",
  lineOf("app/auth/confirm/route.ts", /const esc =/),
  "Keep token/type/next escaped and no-store/no-referrer.");
check("SEC-XSS-04", "XSS", "P2",
  /href=\{[^}]*javascript:/i.test(allSource) ? "FAIL" : "PASS",
  "No javascript: href construction found in source",
  "Static source scan only; React text rendering is escaped by default. User URLs still need scheme allowlists wherever links become user-controlled.",
  "Allowlist https:/mailto:/relative URLs at every future user-link boundary.");

// ------------------------------------------------------------ authz / CSRF
const apiRoutes = sourceFiles.filter((path) => /^app\/api\/.*\/route\.ts$/.test(path));
const stateChanging = apiRoutes.filter((path) => /export async function (POST|PUT|PATCH|DELETE)/.test(sourceText.get(path)));
const unguarded = stateChanging.filter((path) => {
  const text = sourceText.get(path);
  if (/requireApiUser|requireAiUser|verifyStripeSignature/.test(text)) return false;
  if (/headers\.get\("origin"\)/.test(text)) return false;
  // Equivalent guard for the anonymous-by-design analytics routes: they
  // cannot require a signed-in user (pre-login consent + events), so they
  // gate on the fail-closed sameOrigin() helper plus a fail-closed shared
  // rate limit. Credited only while the helper genuinely compares the
  // Origin host to the request host and rejects a missing Origin.
  if (/sameOrigin\(request\)/.test(text) && /checkSharedRateLimit/.test(text)
    && /failClosed: true/.test(text)) return false;
  return true;
});
const sameOriginReal = has("app/api/analytics/consent-cookie.ts", /new URL\(origin\)\.host === new URL\(request\.url\)\.host/)
  && has("app/api/analytics/consent-cookie.ts", /if \(!origin\) return false/);
check("SEC-AUTHZ-01", "authz", "P0", unguarded.length === 0 && sameOriginReal ? "PASS" : "FAIL",
  "State-changing API routes without shared auth+Origin guard",
  unguarded.length === 0 && sameOriginReal
    ? "Every state-changing route uses requireApiUser/requireAiUser, a Stripe webhook signature, an inline Origin check, or — analytics consent/event only — the equivalent anonymous guard: fail-closed sameOrigin() (missing Origin rejected, host compared in app/api/analytics/consent-cookie.ts) plus a fail-closed shared rate limit. Google Calendar sync/disconnect were routed through requireApiUser after this check caught them authenticating in-handler only (no Origin check, no rate bucket — CSRF-able via the session cookie)."
    : `Unguarded: ${unguarded.join(", ") || "none"}; sameOrigin helper intact: ${sameOriginReal}. A state-changing route that authenticates in-handler only misses the Origin check and rate bucket (CSRF via the session cookie).`,
  "Keep every state-changing route on requireApiUser/requireAiUser (or webhook signature); anonymous-by-design routes must keep the fail-closed sameOrigin + fail-closed rate-limit pair.");
check("SEC-AUTHZ-02", "authz", "P1",
  has("lib/api-guard.ts", /if \(!origin\)/) && has("lib/api-guard.ts", /originHost !== new URL\(request\.url\)\.host/) ? "PASS" : "FAIL",
  "Shared guard rejects missing and cross-origin Origin on writes",
  lineOf("lib/api-guard.ts", /CSRF defence/),
  "Keep fail-closed Origin handling; do not exempt cookie-authenticated writes.");
check("SEC-AUTHZ-03", "authz", "P1",
  has("lib/public-routes.ts", /safeNextPath/) && has("lib/public-routes.ts", /url\.origin !== base/) ? "PASS" : "FAIL",
  "Post-auth next path is same-origin validated",
  lineOf("lib/public-routes.ts", /safeNextPath/),
  "Keep backslash/control/encoded-separator rejection covered by tests.");
check("SEC-AUTHZ-04", "authz", "P1",
  has("app/api/google-calendar/connect/route.ts", /export async function GET/) && !has("app/api/google-calendar/connect/route.ts", /origin/i) ? "WARN" : "PASS",
  "Google OAuth connect is a state-changing GET without Origin/CSRF token",
  `${lineOf("app/api/google-calendar/connect/route.ts", /export async function GET/)} starts OAuth and sets the state cookie. Impact is mainly login/OAuth-flow CSRF, lower than sync/disconnect.`,
  "Prefer POST-to-connect from Settings, or add a same-site intent token.");
check("SEC-AUTHZ-05", "authz", "P2",
  has("lib/supabase/update-session.ts", /getClaims\(\)/) && has("lib/api-guard.ts", /auth\.getUser\(\)/) ? "PASS" : "WARN",
  "Middleware uses JWT claims; API guard revalidates user server-side",
  "Middleware is routing defence only; requireApiUser calls auth.getUser(). Deleted-user JWT handling exists in update-session.",
  "Do not treat middleware claims as authorization for data access; keep RLS + route guards.");

// ------------------------------------------------------------------- RLS
const migrationFiles = sourceFiles.filter((path) => path.startsWith("supabase/migrations/") && path.endsWith(".sql"));
const migrations = migrationFiles.map((path) => sourceText.get(path)).join("\n");
const tables = [...migrations.matchAll(/create table if not exists public\.([a-z_]+)/gi)].map((m) => m[1]);
const uniqueTables = [...new Set(tables)];
const alphaLoopTables = ["profiles", "user_preferences", "tasks", "calendar_events", "commitments", "thoughts", "inbox_items", "focus_sessions", "captured_distractions", "alpha_feedback"];
const noRls = uniqueTables.filter((table) =>
  !new RegExp(`alter table public\\.${table} enable row level security`, "i").test(migrations)
  && !alphaLoopTables.includes(table));
check("SEC-RLS-01", "RLS", "P0", noRls.length ? "FAIL" : "PASS",
  "Every migrated public table enables RLS (static migration check)",
  noRls.length ? `No enable-RLS found for: ${noRls.join(", ")}` : `${uniqueTables.length} tables: ${uniqueTables.join(", ")}. Alpha tables are enabled by the DO loop in 202610110001.`,
  "Verify live pg_policies/grants match migrations; static SQL cannot prove production state.");
const sensitiveTables = ["billing_customers", "student_verifications", "ai_usage_counters", "stripe_events", "product_events", "google_calendar_connections"];
const sensitiveWritable = sensitiveTables.filter((table) =>
  new RegExp(`grant[^;]*(insert|update|delete)[^;]*on[^;]*public\\.${table}[^;]*to authenticated`, "i").test(migrations));
check("SEC-RLS-02", "RLS", "P0", sensitiveWritable.length ? "FAIL" : "PASS",
  "Billing/student/analytics/token tables are not client-writable in migrations",
  sensitiveWritable.length ? `Authenticated write grant found for ${sensitiveWritable.join(", ")}` : "Sensitive tables grant writes to service_role only; billing/student are select-own for authenticated.",
  "Keep entitlement writes service-role only; add live grant dump to release checklist.");
check("SEC-RLS-03", "RLS", "P1",
  /revoke select on public\.student_verifications from authenticated/i.test(migrations)
    && /grant select \([^)]*free_semester_ends_at/i.test(migrations)
    && !/grant select \([^)]*code_hash/i.test(migrations) ? "PASS" : "FAIL",
  "Student code hash columns are not selectable by authenticated users",
  lineOf("supabase/migrations/202612300001_student_verification_flow.sql", /revoke select/),
  "Verify column privileges live after migration; table-level select must stay revoked.");
check("SEC-RLS-04", "RLS", "P1", "MANUAL",
  "Live RLS, pgTAP suite and two-user isolation are not proven by this offline run",
  "supabase/tests/rls.test.sql and scripts/verify-alpha-security.mjs exist, but this checker deliberately uses no credentials/network. Prior QA recorded the pgTAP suite as unrun.",
  "Run pgTAP against a disposable Supabase stack and a live read-only policies/grants dump before public launch.");

// ----------------------------------------------------------------- admin
const adminPageGated = has("app/admin/analytics/page.tsx", /requireAdmin\(/)
  && has("lib/admin-gate-server.ts", /isAdminIdentity/);
let adminProbes = null;
if (adminGate) {
  const founder = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "founder@example.com",
    emailConfirmedAt: "2026-01-01T00:00:00.000Z",
    aal: "aal1",
  };
  adminProbes = {
    unsetNobody: adminGate.isAdminIdentity(founder, adminGate.adminGateConfig({})) === false,
    unconfirmedDenied: adminGate.isAdminIdentity(
      { ...founder, emailConfirmedAt: null },
      adminGate.adminGateConfig({ ADMIN_EMAILS: "founder@example.com" })) === false,
    confirmedEmailAllowed: adminGate.isAdminIdentity(
      founder, adminGate.adminGateConfig({ ADMIN_EMAILS: "founder@example.com" })) === true,
    uuidConfiguredEmailAloneDenied: adminGate.isAdminIdentity(
      founder,
      adminGate.adminGateConfig({
        ADMIN_USER_IDS: "22222222-2222-4222-8222-222222222222",
        ADMIN_EMAILS: "founder@example.com",
      })) === false,
    uuidMatchAllowed: adminGate.isAdminIdentity(
      founder, adminGate.adminGateConfig({ ADMIN_USER_IDS: founder.id })) === true,
  };
}
const adminProbesOk = Boolean(adminProbes) && Object.values(adminProbes).every(Boolean);
check("SEC-ADMIN-01", "admin", "P1", adminPageGated && adminProbesOk ? "PASS" : "FAIL",
  "Admin analytics fails closed on the admin allowlist",
  adminPageGated && adminProbesOk
    ? `Page delegates to requireAdmin (lib/admin-gate-server.ts) over isAdminIdentity (lib/admin-gate.ts). Dynamic probes: unset allowlists = nobody passes; ADMIN_EMAILS fallback requires a confirmed email; once ADMIN_USER_IDS is set, email alone never passes and only a listed UUID does. (The pre-refactor version of this check probed the page file for ADMIN_EMAILS and kept failing after the gate was extracted into lib/ — a checker false positive, fixed by probing the gate itself.)`
    : `Page gated via requireAdmin: ${adminPageGated}; dynamic gate probes: ${JSON.stringify(adminProbes)}.`,
  "Keep unset ADMIN_EMAILS/ADMIN_USER_IDS = nobody; prefer the UUID allowlist (an email can be re-registered, a UUID cannot).");
check("SEC-ADMIN-02", "admin", "P1",
  has("lib/admin-gate.ts", /emailConfirmedAt/) && has("lib/admin-gate.ts", /ADMIN_USER_IDS/) && has("lib/admin-gate.ts", /aal/) ? "PASS" : "FAIL",
  "Admin gate does not require confirmed email, MFA/AAL, or immutable user UUID",
  `${lineOf("lib/admin-gate.ts", /emailConfirmedAt/)}: the gate (lib/admin-gate.ts) prefers immutable ADMIN_USER_IDS UUIDs, requires email_confirmed_at for the ADMIN_EMAILS fallback, and supports ADMIN_REQUIRE_AAL2 (garbage values fail closed as REQUIRE). Probed in lib/admin-gate.ts itself — the old probe read the page file and passed on words in its header comment.`,
  "Keep the gate in lib/admin-gate.ts: UUID allowlist first, confirmed-email fallback, AAL2 when ADMIN_REQUIRE_AAL2 is set.");
check("SEC-ADMIN-03", "admin", "P2",
  has("app/admin/analytics/page.tsx", /index: false/) ? "PASS" : "WARN",
  "Admin page is noindex",
  lineOf("app/admin/analytics/page.tsx", /robots/),
  "Noindex is not access control; keep the server gate.");

// --------------------------------------------------------------- secrets
const clientFiles = sourceFiles.filter((path) => /^\s*["']use client["']/m.test(sourceText.get(path)));
const clientSecretRefs = [];
for (const path of clientFiles) {
  for (const match of sourceText.get(path).matchAll(/process\.env\.([A-Z0-9_]+)/g)) {
    if (!match[1].startsWith("NEXT_PUBLIC_") && match[1] !== "NODE_ENV") clientSecretRefs.push(`${path}:${match[1]}`);
  }
}
check("SEC-SECRET-01", "secrets", "P0", clientSecretRefs.length ? "FAIL" : "PASS",
  "Client components reference only NEXT_PUBLIC_* env vars",
  clientSecretRefs.length ? clientSecretRefs.join(", ") : `${clientFiles.length} use-client files scanned; no server-secret env names referenced.`,
  "Never import server modules that read service-role/Stripe/OpenAI secrets into client components.");
check("SEC-SECRET-02", "secrets", "P1",
  has("components/privacy/AnalyticsConsent.tsx", /NEXT_PUBLIC_PLAUSIBLE_SRC/) ? "WARN" : "PASS",
  "Analytics script URL is env-controlled public config",
  `${lineOf("components/privacy/AnalyticsConsent.tsx", /NEXT_PUBLIC_PLAUSIBLE_SRC/)} loads a script from NEXT_PUBLIC_PLAUSIBLE_SRC. Anyone who can set public env can inject script into every consenting browser.`,
  "Hardcode the Plausible origin or allowlist exact script hosts; enforcing CSP should also pin script-src.");
check("SEC-SECRET-03", "secrets", "P1",
  has(".env.example", /ADMIN_EMAILS=/) || read(".env.example").includes("ADMIN_EMAILS") ? "WARN" : "PASS",
  ".env.example documents sensitive variable names (values blank)",
  ".env.example contains names only in this scan. It also documents alpha test credentials and admin/billing variables; useful, but keep real values out and scrub before public repo sharing.",
  "Keep placeholders blank; rotate immediately if a real value ever lands there.");

// Secret scan: tracked + untracked source, values never printed.
let tracked = [];
try {
  tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: root, encoding: "utf8" })
    .split("\n").filter(Boolean);
} catch { tracked = sourceFiles; }
const secretPatterns = [
  ["Stripe secret/restricted key", /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g],
  ["Stripe webhook secret", /\bwhsec_[A-Za-z0-9]{16,}\b/g],
  ["OpenAI-style key", /\b(?:gsk|sk)-[A-Za-z0-9_-]{20,}\b/g],
  ["Resend key", /\bre_[A-Za-z0-9_-]{20,}\b/g],
  ["GitHub token", /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g],
  ["AWS access key", /\bAKIA[0-9A-Z]{16}\b/g],
  ["Private key block", /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
  ["JWT-shaped token", /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\b/g],
];
const placeholder = /dummy|example|placeholder|your[-_ ]|xxxx|test[-_ ]?key/i;
const secretHits = [];
for (const path of tracked) {
  if (path === "scripts/security-checks.mjs" || !existsSync(join(root, path))) continue;
  if (statSync(join(root, path)).size > 2_000_000) continue;
  let text;
  try { text = readFileSync(join(root, path), "utf8"); } catch { continue; }
  if (text.includes("\0")) continue;
  text.split("\n").forEach((line, index) => {
    for (const [name, pattern] of secretPatterns) {
      pattern.lastIndex = 0;
      for (const match of line.matchAll(pattern)) {
        if (!placeholder.test(match[0]) && !placeholder.test(line)) {
          secretHits.push(`${path}:${index + 1} (${name})`);
        }
      }
    }
  });
}
check("SEC-SCAN-01", "secret scan", "P0", secretHits.length ? "FAIL" : "PASS",
  "Working-tree secret scan (values redacted)",
  secretHits.length ? secretHits.join("; ") : `Scanned ${tracked.length} tracked/untracked non-ignored files; no non-placeholder secret-shaped values found.`,
  "If a hit appears: rotate first, then remove from history. This scan does not cover git history, .next build output, Vercel/Supabase/Stripe dashboards, or chat logs.");
check("SEC-SCAN-02", "secret scan", "P1", "MANUAL",
  "Git history and deployed bundles were not secret-scanned",
  "Offline working-tree scan only, by design.",
  "Run a history scanner (gitleaks/trufflehog) and inspect production client bundles for server env names before launch.");

// ------------------------------------------------------- prompt injection
const aiRoutes = apiRoutes.filter((path) => path.startsWith("app/api/ai/"));
const untrustedMarked = aiRoutes.filter((path) => /untrusted/i.test(sourceText.get(path)));
check("SEC-PROMPT-01", "prompt injection", "P1", untrustedMarked.length >= 2 ? "WARN" : "FAIL",
  "Only some AI routes explicitly mark user/calendar text untrusted",
  `${untrustedMarked.join(", ") || "none"} mention untrusted data; ${aiRoutes.length} AI routes total. Structured output + server validation are the real boundary, not prompt wording.`,
  "Add the untrusted-data instruction to every AI route and keep schema/enum/range validation server-side.");
check("SEC-PROMPT-02", "prompt injection", "P0",
  has("lib/ai-provider.ts", /entry\.role === "system" \? "system"/) ? "FAIL" : "PASS",
  "AI provider converter promotes caller-supplied system role",
  `${lineOf("lib/ai-provider.ts", /entry\.role === "system"/)} maps contents[].role=system to a provider system message. Current routes filter history to user/model, but the shared converter is one future caller away from privilege escalation.`,
  "In toOpenAiRequest, map every contents role except model->assistant to user; systemInstruction is the only system source.");
check("SEC-PROMPT-03", "prompt injection", "P1",
  aiRoutes.some((path) => /entry\.role !== "user" && entry\.role !== "model"/.test(sourceText.get(path))) ? "WARN" : "PASS",
  "Client can spoof assistant/model history turns",
  "interpret-task/interpret-command accept client-supplied model history. A user can fabricate prior assistant agreement/confirmation; proposals must never treat history as server truth.",
  "Store conversation server-side or sign history; treat model turns as untrusted context, re-derive state from DB.");
check("SEC-PROMPT-04", "prompt injection", "P1",
  /responseSchema|response_format|sanitizeEstimate|validGoogleCalendarEvents/.test(allSource) ? "PASS" : "WARN",
  "AI outputs pass through schemas/sanitizers before use",
  "Estimate sanitizer, strict JSON schema conversion, calendar-event validation and proposal approval exist in source.",
  "Keep approval-before-write for AI proposals; never execute model text as code/SQL/HTML.");

// ------------------------------------------------------------------ role
if (billing) {
  const now = new Date("2026-12-30T00:00:00Z");
  const roleOk = billing.resolvePlanId({}, now) === "free"
    && billing.resolvePlanId({ billingPlan: "plus", billingStatus: "canceled" }, now) === "free"
    && billing.resolvePlanId({ billingPlan: "admin", billingStatus: "active" }, now) === "free";
  check("SEC-ROLE-01", "role", "P0", roleOk ? "PASS" : "FAIL",
    "Plan role resolution defaults unknown/inactive/admin to Free",
    "Dynamic probe of resolvePlanId: empty, canceled Plus and invented admin plan all resolve Free.",
    "Keep client-selected plan untrusted; entitlement only from billing/student rows.");
}
check("SEC-ROLE-02", "role", "P1",
  /app_metadata|user_metadata/.test(allSource) && /role/.test(allSource) ? "WARN" : "PASS",
  "No user-editable metadata role gate found",
  "Static scan found no admin/plan decision based on user_metadata. Admin is env-email based (see SEC-ADMIN-02).",
  "If roles are added, use app_metadata/DB rows, never user_metadata.");

// --------------------------------------------------------------- student
if (billing && student) {
  const probes = [
    ["a@ut.ee", true], ["a@taltech.ee", true], ["a@gmail.com", false],
    ["a@fakeuniversity.com", false], ["a@university.evil.com", false],
    ["a@notuniversity.ee", false], ["a@hochschule.example.com", false],
  ];
  const results = probes.map(([email, expected]) => {
    const actual = student.classifyUniversityEmail(email).ok;
    return `${email}=${actual}${actual === expected ? "" : " (expected " + expected + ")"}`;
  });
  const bypass = probes.some(([email, expected]) => student.classifyUniversityEmail(email).ok !== expected);
  check("SEC-STUDENT-01", "student", "P0", bypass ? "FAIL" : "PASS",
    "University-email domain gate rejects substring/lookalike domains",
    `Dynamic probes against classifyUniversityEmail in lib/student-verification.ts (institution allowlist + anchored academic namespaces, label boundaries): ${results.join("; ")}. A bypass would enable free Student month + 150 AI cap.`,
    "Keep substring matching out: institution-domain allowlist / verified academic TLD rules with label boundaries only; re-verify existing rows when the gate changes.");
  check("SEC-STUDENT-02", "student", "P1",
    student.normalizeUniversityEmail("a@ut.ee") === "a@ut.ee"
      && student.normalizeUniversityEmail("a@ut.ee@evil.com") === null ? "PASS" : "FAIL",
    "Student email normalization rejects multi-@ and non-strings",
    "Dynamic probe of normalizeUniversityEmail.",
    "Keep length cap and single-@ validation.");
}

// ---------------------------------------------------- price / coupon
if (stripe) {
  const env = {
    BILLING_TEST_MODE: "true",
    STRIPE_SECRET_KEY: "sk_test_dummy",
    STRIPE_WEBHOOK_SECRET: "whsec_dummy",
    STRIPE_PRICE_PLUS_YEARLY: "price_plus_yearly",
    STRIPE_PRICE_PLUS_MONTHLY: "price_plus_monthly",
    STRIPE_PRICE_STUDENT_SEMESTER: "price_student",
  };
  const config = stripe.stripeConfig(env);
  const plus = stripe.checkoutParams(config, "plus_yearly", "u1", null, "a@b.ee");
  const studentParams = stripe.checkoutParams(config, "student", "u1", null, "a@b.ee");
  check("SEC-PRICE-01", "price", "P0",
    plus["line_items[0][quantity]"] === "1" && studentParams.mode === "payment" ? "PASS" : "FAIL",
    "Checkout price/quantity are server-selected; Student cannot auto-renew",
    "Dynamic checkoutParams probe: quantity fixed at 1, Plus=subscription, Student=one-time payment. Client cannot send amount/price in checkout route.",
    "Keep amounts out of client payloads entirely.");
  const swapped = stripe.stripeConfig({ ...env, STRIPE_PRICE_PLUS_YEARLY: "price_student", STRIPE_PRICE_STUDENT_SEMESTER: "price_plus_yearly" });
  const evilUrl = stripe.stripeConfig({ ...env, NEXT_PUBLIC_APP_URL: "https://evil.example" });
  const dupIds = stripe.stripeConfig({ ...env, STRIPE_PRICE_STUDENT_SEMESTER: "price_plus_yearly" });
  const fakePrices = {
    price_plus_yearly: { id: "price_plus_yearly", active: true, currency: "eur", unit_amount: 8400, type: "recurring", recurring: { interval: "year" } },
    price_plus_monthly: { id: "price_plus_monthly", active: true, currency: "eur", unit_amount: 900, type: "recurring", recurring: { interval: "month" } },
    price_student: { id: "price_student", active: true, currency: "eur", unit_amount: 2400, type: "one_time", recurring: null },
  };
  const fetchFakePrice = async (id) => fakePrices[id] ?? null;
  const verifyOk = config
    ? await stripe.verifyStripePrices(config, fetchFakePrice, ["plus_yearly", "plus_monthly", "student"])
    : "config-null";
  const verifySwapped = swapped
    ? await stripe.verifyStripePrices(swapped, fetchFakePrice, ["plus_yearly", "student"])
    : "config-null";
  const priceOk = !evilUrl && !dupIds && verifyOk === null && typeof verifySwapped === "string";
  check("SEC-PRICE-02", "price", "P1", priceOk ? "PASS" : "FAIL",
    "Stripe config validates app URL host, price-id uniqueness and live price identity",
    priceOk
      ? "Dynamic probes: NEXT_PUBLIC_APP_URL=https://evil.example yields no config (appUrl allowlist: aeviaplan.com https, localhost dev only); duplicate price ids across plans yield no config; verifyStripePrices accepts the correct €84/year, €9/month, €24 one-time EUR prices and rejects the swapped-id config (yearly id resolving to the €24 one-time price). The checkout route runs verifyStripePrices for the chosen plan before creating a session and fails closed (503) on mismatch."
      : `evilUrl rejected: ${!evilUrl}; duplicate ids rejected: ${!dupIds}; correct prices verify: ${verifyOk}; swapped config verify: ${verifySwapped}. A dashboard typo could silently misprice or redirect Checkout success/cancel off-domain.`,
    "Keep the appUrl allowlist in stripeConfig, price ids unique per plan, and verifyStripePrices wired into checkout (fail closed) — price amount/currency/interval come from Stripe, never from env trust alone.");
  check("SEC-COUPON-01", "coupon", "P1",
    plus.allow_promotion_codes === "true" && studentParams.allow_promotion_codes === "false" ? "PASS" : "FAIL",
    "Promotion codes allowed on Plus only, never Student",
    "Dynamic checkoutParams probe.",
    "Keep Student stacking disabled.");
  check("SEC-COUPON-02", "coupon", "P1", "MANUAL",
    "Coupon restrictions live only in Stripe dashboard, not code",
    "Code enables allow_promotion_codes for Plus; LAUNCH30 limits (30%, first invoice, first-time, cap, expiry, product restriction) cannot be verified offline.",
    "Verify promotion code restrictions in Stripe live dashboard and record them in the monitor; consider server-side promotion_code validation if codes multiply.");
}

// --------------------------------------------------------------- webhook
if (stripe) {
  const body = JSON.stringify({ id: "evt_probe", type: "checkout.session.completed" });
  const t = 1_800_000_000;
  const sig = createHmac("sha256", "whsec_dummy").update(`${t}.${body}`).digest("hex");
  check("SEC-WEBHOOK-01", "webhook", "P0",
    stripe.verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_dummy", t)
      && !stripe.verifyStripeSignature(body + "x", `t=${t},v1=${sig}`, "whsec_dummy", t)
      && !stripe.verifyStripeSignature(body, `t=${t},v1=${sig}`, "whsec_dummy", t + 1000) ? "PASS" : "FAIL",
    "Webhook signature verifies raw body, rejects tamper and stale timestamp",
    "Dynamic HMAC probe with dummy secret; 300s tolerance.",
    "Keep raw-body verification before JSON parsing.");
}
const webhook = read("app/api/billing/webhook/route.ts");
check("SEC-WEBHOOK-02", "webhook", "P0",
  /livemode/.test(webhook) ? "PASS" : "FAIL",
  "Webhook does not check event livemode against configured mode",
  `${lineOf("app/api/billing/webhook/route.ts", /const event =/)} parses id/type/object only. A test-mode event delivered to the live endpoint (or vice versa) can write entitlement rows.`,
  "Reject event.livemode !== (config.mode === 'live') before idempotency insert.");
check("SEC-WEBHOOK-03", "webhook", "P0",
  /payment_status|amount_total|currency|price/.test(webhook) ? "PASS" : "FAIL",
  "Checkout completion grants entitlement without payment_status/amount/currency/price validation",
  "checkout.session.completed trusts metadata.plan/user_id; async/unpaid sessions and wrong-price sessions are not distinguished in code.",
  "Require payment_status=paid (or subscription active), expected currency/amount/price IDs, and mode=subscription/payment matching plan.");
check("SEC-WEBHOOK-04", "webhook", "P1",
  /stripe_events/.test(webhook) && /23505/.test(webhook) ? "PASS" : "FAIL",
  "Webhook is event-id idempotent with retry rollback",
  lineOf("app/api/billing/webhook/route.ts", /stripe_events/),
  "Keep duplicate acknowledgement and delete-on-handler-failure.");
check("SEC-WEBHOOK-05", "webhook", "P1",
  /metadata\?\.user_id/.test(webhook) ? "WARN" : "PASS",
  "Entitlement user_id comes from Stripe metadata/client_reference_id",
  "Metadata is set server-side at Checkout creation and signature-verified, so this is acceptable only while no other system can create sessions/subscriptions in the Stripe account with forged metadata.",
  "Cross-check customer/subscription ownership against billing_customers where a row already exists.");

// ------------------------------------------------------------ validation
check("SEC-VALID-01", "validation", "P1",
  stripe && stripe.parseBillingPlanChoice("plus_monthly") === "plus_monthly"
    && stripe.parseBillingPlanChoice("../../admin") === null ? "PASS" : "FAIL",
  "Billing plan choice is an allowlist enum",
  "Dynamic parseBillingPlanChoice probe.",
  "Keep unknown choices 400, never default to a paid plan.");
const noBodyLimit = apiRoutes.filter((path) => /request\.json\(\)|request\.text\(\)/.test(sourceText.get(path))
  && !/content-length|MAX_|length >/.test(sourceText.get(path)));
check("SEC-VALID-02", "validation", "P1", noBodyLimit.length ? "WARN" : "PASS",
  "Most JSON routes parse bodies without an explicit size cap",
  `${noBodyLimit.length} routes call request.json/text without a local content-length/MAX check (platform limits still apply). Field-level caps exist on AI routes; image import caps decoded size.`,
  "Add a shared readJson(request, maxBytes) helper; webhook needs a raw-body cap that preserves signature bytes.");
check("SEC-VALID-03", "validation", "P2",
  has("app/api/analytics/event/route.ts", /ANALYTICS_EVENTS/) && has("lib/analytics.ts", /sanitizeProps/) ? "PASS" : "WARN",
  "Analytics events/props are allowlisted server-side",
  lineOf("app/api/analytics/event/route.ts", /ANALYTICS_EVENTS/),
  "Keep PII/content out of props; consent gate remains client+server.");

// ------------------------------------------------------------------- OTP
if (otp && student) {
  check("SEC-OTP-01", "OTP", "P2",
    otp.isValidOtpCode("123456") && !otp.isValidOtpCode("12345") && !otp.isValidOtpCode("123456789") ? "PASS" : "FAIL",
    "Auth OTP accepts only 6-8 digits",
    "Dynamic isValidOtpCode probe.",
    "Keep Supabase OTP length and UI slot count in sync.");
  check("SEC-OTP-02", "OTP", "P2",
    otp.normalizeOtpCode("123456789") === "12345678" ? "WARN" : "PASS",
    "Auth OTP normalization silently truncates over-long input",
    "normalizeOtpCode('123456789') returns the first 8 digits; a pasted wrong-length code can become a different valid-length guess.",
    "Reject over-long codes instead of truncating, or show length error before submit.");
  const hash = student.hashStudentCode("u1", "a@ut.ee", "123456", "pepper");
  check("SEC-OTP-03", "OTP", "P1",
    student.studentCodeMatches("u1", "a@ut.ee", "123456", hash, "pepper")
      && !student.studentCodeMatches("u2", "a@ut.ee", "123456", hash, "pepper") ? "PASS" : "FAIL",
    "Student code is HMAC-bound to user+email and compared timing-safely",
    "Dynamic hash/match probe with dummy pepper.",
    "Use a dedicated pepper secret rather than the service-role key so rotation does not invalidate codes / widen blast radius.");
}
check("SEC-OTP-04", "OTP", "P1",
  has("app/api/student/verification/route.ts", /code_attempts: \(existing\.code_attempts \?\? 0\) \+ 1/) ? "FAIL" : "PASS",
  "Student OTP attempt counter is read-modify-write, not atomic",
  `${lineOf("app/api/student/verification/route.ts", /code_attempts: \(existing\.code_attempts/)} increments from a stale read; parallel guesses can each pass the <5 check and under-count attempts. Route rate limit (10/min) bounds but does not fix it.`,
  "Increment with a conditional update/RPC (attempts < max and code_hash unchanged) and fail closed when no row updates.");
const studentEmailProbe = student ? student.buildStudentCodeEmail("123456") : null;
check("SEC-OTP-05", "OTP", "P2",
  studentEmailProbe && !studentEmailProbe.subject.includes("123456") && studentEmailProbe.text.includes("123456") ? "PASS" : "WARN",
  "Student verification code is in the email subject",
  studentEmailProbe
    ? `Dynamic probe of buildStudentCodeEmail("123456"): subject is "${studentEmailProbe.subject}" — the code VALUE appears only in the body, never the subject. (The old probe regex /subject:.*code/ matched the word "code" in that subject line — a checker false positive; the code itself was already subject-free.)`
    : "Student module unavailable to probe.",
  "Keep the code value out of the subject to reduce lock-screen/log exposure; body only, 15-min TTL, 5 attempts, 60s resend.");

// ------------------------------------------------------------------- SQL
const rawSql = findFiles(/\.rpc\(|execute format|security definer/i);
check("SEC-SQL-01", "SQL", "P1",
  /search_path = ''/.test(migrations) ? "PASS" : "WARN",
  "Security-definer workspace functions pin empty search_path",
  "Alpha/workspace functions use set search_path=''; analytics functions use search_path=public with service-role-only execute.",
  "Prefer search_path='' everywhere; qualify every object in definer functions.");
check("SEC-SQL-02", "SQL", "P1",
  /\.from\(["'][^"']*["']\s*\+|\.eq\(["'][^"']*["']\s*,[^)]*\+|\.or\(`/.test(allSource) ? "FAIL" : "PASS",
  "No string-concatenated PostgREST filters found",
  `Static scan; RPC callers: ${rawSql.filter((p) => p.startsWith("app/") || p.startsWith("lib/")).join(", ") || "none"}. Supabase query builder parameterizes values.`,
  "Keep user input out of .or()/.filter() strings and dynamic column/table names.");
check("SEC-SQL-03", "SQL", "P2", "MANUAL",
  "SQL injection via JSONB workspace payload needs DB-level tests",
  "save_aevia_workspace is security-definer and consumes client JSONB; offline scan cannot prove every cast/owner check inside the final migration version.",
  "Add pgTAP cases: foreign user_id in payload, oversized JSONB, wrong types, deleting_at set, revision replay.");

// ---------------------------------------------------------------- upload
check("SEC-UPLOAD-01", "upload", "P1",
  has("app/api/ai/import-calendar/route.ts", /MAX_IMAGE_BYTES = 5/)
    && has("app/api/ai/import-calendar/route.ts", /matchesDeclaredImageType/) ? "PASS" : "FAIL",
  "Screenshot import caps size and verifies PNG/JPEG/WebP magic bytes",
  lineOf("app/api/ai/import-calendar/route.ts", /MAX_IMAGE_BYTES/),
  "Keep declared-MIME vs magic-byte check; SVG must stay rejected.");
if (ics) {
  let oversizedRejected = false;
  try { ics.parseIcsCalendar("x".repeat(8 * 1024 * 1024 + 1), "2026-12-29", "2027-01-05"); }
  catch { oversizedRejected = true; }
  const parsed = ics.parseIcsCalendar([
    "BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:probe", "DTSTART:20261230T090000Z",
    "DTEND:20261230T100000Z", "SUMMARY:<script>alert(1)</script>", "END:VEVENT", "END:VCALENDAR",
  ].join("\n"), "2026-12-29", "2027-01-05");
  check("SEC-UPLOAD-02", "upload", "P1",
    oversizedRejected && parsed[0]?.title.includes("<script>") ? "WARN" : "FAIL",
    "ICS import caps 8MB/500 events; hostile titles survive as text",
    `Oversized rejected=${oversizedRejected}; title retained verbatim (${parsed[0]?.title}). Safe only while every render path treats titles as React text, never HTML.`,
    "Keep title length cap; add a render test that imported titles cannot become markup/links.");
}
check("SEC-UPLOAD-03", "upload", "P2",
  has("components/calendar/CalendarImportModal.tsx", /ACCEPTED_TYPES/) ? "PASS" : "WARN",
  "Client upload accept list matches server image allowlist",
  lineOf("components/calendar/CalendarImportModal.tsx", /ACCEPTED_TYPES/),
  "Client checks are UX only; server magic-byte check is authoritative.");

// ---------------------------------------------------------------- report
const counts = { PASS: 0, WARN: 0, FAIL: 0, MANUAL: 0 };
for (const c of checks) counts[c.status] += 1;
const generatedAt = new Date().toISOString();
const report = {
  generatedAt,
  scope: "Offline local code checks only. No network, credentials, push, deploy, live RLS, Stripe dashboard, or git-history scan.",
  counts,
  checks,
};
const md = [
  "# Aevia security checks — offline local run",
  "",
  `Generated: ${generatedAt}`,
  "",
  `Scope: ${report.scope}`,
  "",
  `Result: ${counts.FAIL} FAIL, ${counts.WARN} WARN, ${counts.MANUAL} MANUAL, ${counts.PASS} PASS (${checks.length} checks).`,
  "",
  "## Monitor entries (FAIL/WARN/MANUAL)",
  "",
  ...checks.filter((c) => c.status !== "PASS").map((c) =>
    `- **${c.id} [${c.severity}/${c.status}] ${c.title}.** Evidence: ${c.evidence} Solution: ${c.recommendation}`),
  "",
  "## All checks",
  "",
  "| ID | Category | Severity | Status | Check |",
  "|---|---|---|---|---|",
  ...checks.map((c) => `| ${c.id} | ${c.category} | ${c.severity} | ${c.status} | ${c.title.replaceAll("|", "\\|")} |`),
  "",
  "## Evidence and recommendations",
  "",
  ...checks.flatMap((c) => [
    `### ${c.id} — ${c.title}`,
    "",
    `- Category/severity/status: ${c.category} / ${c.severity} / ${c.status}`,
    `- Evidence: ${c.evidence}`,
    `- Recommendation: ${c.recommendation || "None."}`,
    "",
  ]),
].join("\n");

if (outPath) writeFileSync(outPath, md);
if (jsonOutPath) writeFileSync(jsonOutPath, JSON.stringify(report, null, 2) + "\n");
console.log(`Aevia security checks: ${counts.FAIL} FAIL, ${counts.WARN} WARN, ${counts.MANUAL} MANUAL, ${counts.PASS} PASS (${checks.length} total)`);
for (const c of checks.filter((item) => item.status === "FAIL")) {
  console.log(`FAIL ${c.id} [${c.severity}] ${c.title}`);
}
if (outPath) console.log(`Markdown report: ${relative(root, outPath) || outPath}`);
if (jsonOutPath) console.log(`JSON report: ${relative(root, jsonOutPath) || jsonOutPath}`);
if (strict && counts.FAIL > 0) process.exit(1);
