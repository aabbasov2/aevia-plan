import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Inventory §11: prune_analytics() existed but was never scheduled, so
// the 13-month retention promise was unenforced. Migration 007 is the
// prepared (NOT-YET-APPLIED, staging-first) fix. These guards pin its
// safety properties so a later edit can't quietly make it dangerous
// or non-idempotent.

const sql = readFileSync(
  new URL("../supabase/migrations/202612300007_prune_scheduling.sql", import.meta.url),
  "utf8",
);

test("migration 007 is clearly marked not-yet-applied / staging-first", () => {
  assert.match(sql, /NOT YET APPLIED/);
  assert.match(sql, /STAGING-FIRST/);
  assert.match(sql, /after 202612300006/);
});

test("schedules prune_analytics weekly via pg_cron, idempotently", () => {
  assert.match(sql, /cron\.schedule\(/);
  assert.match(sql, /aevia-prune-analytics-weekly/);
  assert.match(sql, /select public\.prune_analytics\(\);/);
  // Re-running must replace, not duplicate: unschedule-by-name first.
  assert.match(sql, /cron\.unschedule\(jobid\)/);
});

test("student_code_sends gets a scheduled 30-day prune", () => {
  assert.match(sql, /create or replace function public\.prune_student_code_sends\(\)/);
  assert.match(sql, /delete from public\.student_code_sends\s+where sent_at < now\(\) - interval '30 days'/);
  assert.match(sql, /aevia-prune-student-code-sends-weekly/);
  assert.match(sql, /select public\.prune_student_code_sends\(\);/);
});

test("prune function is service-role only, and a missing pg_cron cannot fail the migration", () => {
  assert.match(sql, /revoke all on function public\.prune_student_code_sends\(\) from anon, authenticated, public/);
  assert.match(sql, /grant execute on function public\.prune_student_code_sends\(\) to service_role/);
  assert.match(sql, /if exists \(select 1 from pg_extension where extname = 'pg_cron'\)/);
  assert.match(sql, /raise notice 'pg_cron unavailable/);
});
