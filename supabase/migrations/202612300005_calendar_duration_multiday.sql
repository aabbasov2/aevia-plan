-- Multi-day calendar events (Lane H integration, 30 Dec 2026).
-- calendar_events.duration_minutes was capped at 1440 (one day) by the
-- inline check in 202610110001, so multi-day / all-day-span events from
-- ICS or Google Calendar (client sync already allows up to 7 days =
-- 10080 minutes, MAX_SYNC_DURATION_MINUTES in lib/calendar-sync.ts)
-- could not be saved to the cloud workspace. Widen the check to 10080.
-- Idempotent: safe to re-run; drops whichever duration check is present
-- and re-adds the named one.
--
-- NOT applied by this change — apply via the usual migration route.
--
-- Rollback (only valid once no rows exceed 1440 minutes):
--   alter table public.calendar_events
--     drop constraint if exists calendar_events_duration_minutes_check;
--   alter table public.calendar_events
--     add constraint calendar_events_duration_minutes_check
--     check (duration_minutes between 1 and 1440);

alter table public.calendar_events
  drop constraint if exists calendar_events_duration_minutes_check;

alter table public.calendar_events
  add constraint calendar_events_duration_minutes_check
  check (duration_minutes between 1 and 10080);
