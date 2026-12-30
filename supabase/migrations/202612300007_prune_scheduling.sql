-- =====================================================================
-- NOT YET APPLIED — OPS MIGRATION, STAGING-FIRST.
-- Do NOT apply to production before a staging rehearsal. Apply order:
-- after 202612300006. Written 2026-12-30 (leftover-inventory lane §11).
--
-- Problem: public.prune_analytics() exists (migration 202612290003) but
-- nothing schedules it, so the 13-month analytics/AI-ledger retention
-- promised in the privacy policy is unenforced. student_code_sends
-- rows are only pruned opportunistically inside student_start_code
-- (30 days); an idle period leaves them in place indefinitely.
--
-- This migration:
--   1. adds public.prune_student_code_sends() (30-day window, matching
--      the privacy policy and the existing opportunistic prune);
--   2. schedules both prunes weekly via pg_cron, idempotently
--      (re-running replaces the named jobs, never duplicates them).
-- If pg_cron is unavailable on the target, step 2 is skipped with a
-- NOTICE instead of failing the migration — schedule the two SELECTs
-- weekly from the Supabase dashboard (Database → Cron Jobs) instead
-- and record that in the runbook.
-- =====================================================================

-- 1. student_code_sends prune (30 days) --------------------------------
create or replace function public.prune_student_code_sends() returns void
language sql security definer set search_path = public as $$
  delete from public.student_code_sends
  where sent_at < now() - interval '30 days';
$$;
revoke all on function public.prune_student_code_sends() from anon, authenticated, public;
grant execute on function public.prune_student_code_sends() to service_role;

-- 2. Weekly pg_cron schedules (idempotent) -----------------------------
create extension if not exists pg_cron;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Replace any previous schedule under the same names.
    perform cron.unschedule(jobid)
    from cron.job
    where jobname in ('aevia-prune-analytics-weekly', 'aevia-prune-student-code-sends-weekly');

    perform cron.schedule(
      'aevia-prune-analytics-weekly',
      '0 3 * * 0',  -- Sundays 03:00 UTC
      $job$ select public.prune_analytics(); $job$
    );
    perform cron.schedule(
      'aevia-prune-student-code-sends-weekly',
      '30 3 * * 0', -- Sundays 03:30 UTC
      $job$ select public.prune_student_code_sends(); $job$
    );
  else
    raise notice 'pg_cron unavailable: schedule prune_analytics() and prune_student_code_sends() weekly from the Supabase dashboard instead';
  end if;
end $$;

-- Post-apply verification (run manually, record output in the runbook):
--   select jobid, jobname, schedule, active from cron.job
--     where jobname like 'aevia-prune-%';
--   select min(created_at) from public.product_events;  -- must be >= now() - 13 months after first run
--   select max(sent_at) from public.student_code_sends; -- rows older than 30 days must be gone after first run
