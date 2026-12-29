# Supabase baseline — 2026-12-29, project jygrkebdfrxotqvnzily
Problem: live has 11 public tables; repo defines 15. Missing live: assistant_messages, billing_customers, student_verifications, ai_usage_counters. Migration history empty; application was manual/selective. Blind replay is idempotent but masks drift/resets policies; repair-all would skip missing tables; pull-only freezes them out.
Solution — prove, repair, push only missing:
1. Snapshot/backup. Preflight read-only: information_schema.columns diff, pg_policies, role_table_grants, auth.users trigger, pg_proc hash for load/save/create_profile, deleting_at column.
2. Repair only proven-applied versions (expected 202610110001, 202610180001, 202610180002): `supabase migration repair --status applied <version>`.
3. `supabase db push` runs only 202610120001, 202612270001, 202612280001, 202612280002, 202612280003.
4. Drift in applied versions -> fix-forward migration, never edit old files.
5. Verify 15 tables + RLS, run supabase/tests/rls.test.sql, assistant chat persists, tier lookup, deletion tombstone blocks save.
Future: new migration + db push only.
