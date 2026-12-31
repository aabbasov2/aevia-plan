-- RLS regression suite (6A). Run with `supabase test db` against the LOCAL
-- stack only. First run 2026-12-31 against a local PostgreSQL 16 + pgTAP
-- approximation of the Supabase stack (see stranger-test run log).
-- Assumes 6A applied (student_verifications select-own only, explicit grants).
-- Fixture approach: insert auth.users rows directly, then set role +
-- request.jwt.claims per actor, the standard Supabase RLS test pattern.

begin;
select plan(28);

-- Fixtures -----------------------------------------------------------------
insert into auth.users (id, email) values
  ('11111111-1111-1111-1111-111111111111', 'a@example.test'),
  ('22222222-2222-2222-2222-222222222222', 'b@example.test')
on conflict (id) do nothing;
-- profiles auto-created by on_auth_user_created_profile trigger; assert it:
select is((select count(*)::int from public.profiles
           where id in ('11111111-1111-1111-1111-111111111111',
                        '22222222-2222-2222-2222-222222222222')), 2,
          'profile trigger creates both profiles');

-- Helper macros are inlined: switch actor with
--   set local role authenticated;
--   select set_config('request.jwt.claims',
--     '{"sub":"<uuid>","role":"authenticated"}', true);

-- Owner CRUD + cross-user isolation on a representative workspace table ----
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
insert into public.tasks (user_id, id, title, duration_minutes, project, data) values
  ('11111111-1111-1111-1111-111111111111',
   'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'A task', 30, 'personal', '{}'::jsonb);
select is((select count(*)::int from public.tasks), 1, 'owner sees own task');

select set_config('request.jwt.claims',
  '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.tasks), 0,
          'cross-user select returns 0 rows');
select throws_ok(
  $$insert into public.tasks (user_id, id, title, duration_minutes, project, data) values
    ('11111111-1111-1111-1111-111111111111',
     'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', 'forged', 30, 'personal', '{}'::jsonb)$$,
  '42501', null, 'cross-user insert denied by with-check');
update public.tasks set title = 'hijacked';
select is((select count(*)::int from public.tasks where title = 'hijacked'), 0,
          'cross-user update touches 0 rows');
delete from public.tasks;
reset role;
select is((select count(*)::int from public.tasks), 1,
          'cross-user delete removed nothing');

-- Anon denied everywhere ----------------------------------------------------
set local role anon;
select throws_ok($$select * from public.tasks$$, '42501', null,
                 'anon cannot select tasks');
select throws_ok($$select * from public.profiles$$, '42501', null,
                 'anon cannot select profiles');
reset role;

-- Service-only tables deny authenticated ------------------------------------
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok($$select count(*) from public.google_calendar_connections$$, '42501', null,
          'google tokens invisible to authenticated (grant-denied)');
select throws_ok(
  $$insert into public.ai_usage_counters (user_id, day, count) values
    ('11111111-1111-1111-1111-111111111111', current_date, 0)$$,
  '42501', null, 'authenticated cannot write ai_usage_counters');

-- Finding 1 regression: student self-verification ---------------------------
select throws_ok(
  $$insert into public.student_verifications
      (user_id, university_email, institution_domain, status, expires_at)
    values ('11111111-1111-1111-1111-111111111111',
            'a@uni.example', 'uni.example', 'verified', now() + interval '10 years')$$,
  '42501', null, 'user cannot self-verify student status (6A)');
select throws_ok(
  $$insert into public.billing_customers (user_id, plan, status)
    values ('11111111-1111-1111-1111-111111111111', 'plus', 'active')$$,
  '42501', null, 'user cannot self-grant Plus billing row');

-- user_preferences: direct write denied (RPC-only path) ---------------------
select throws_ok(
  $$insert into public.user_preferences (user_id, revision, data)
    values ('11111111-1111-1111-1111-111111111111', 0, '{}'::jsonb)$$,
  '42501', null, 'direct user_preferences insert denied (select-only grant)');

-- RPC surface ----------------------------------------------------------------
select lives_ok($$select public.load_aevia_workspace()$$,
                'authenticated can load own workspace');
-- Since 202612280002 save_aevia_workspace no longer raises on conflict: it
-- returns -(current_revision + 1) as a sentinel. Current revision here is 0
-- (row created by the load above), so a stale save must return -1.
select is((select public.save_aevia_workspace('{}'::jsonb, 999)), -1::bigint,
          'save with stale revision returns negative conflict sentinel');
reset role;
set local role anon;
select throws_ok($$select public.load_aevia_workspace()$$, '42501', null,
                 'anon cannot execute load_aevia_workspace');
select throws_ok($$select public.save_aevia_workspace('{}'::jsonb, 0)$$,
                 '42501', null, 'anon cannot execute save_aevia_workspace');
reset role;

--    thoughts, inbox_items, focus_sessions, captured_distractions,
--    no policy grants anon anything.

-- Cross-user isolation on every remaining user table -----------------------
-- Seed one A-owned row per table as postgres, then read as B: 0 rows each.
insert into public.calendar_events (user_id, title, starts_at, duration_minutes, kind, data)
  values ('11111111-1111-1111-1111-111111111111', 'A event', now(), 30, 'meeting', '{}'::jsonb);
insert into public.commitments (user_id, title, cadence, project, data)
  values ('11111111-1111-1111-1111-111111111111', 'A commitment', '{"kind":"weekly"}'::jsonb, 'personal', '{}'::jsonb);
insert into public.thoughts (user_id, content, status, captured_at, data)
  values ('11111111-1111-1111-1111-111111111111', 'A thought', 'unprocessed', now(), '{}'::jsonb);
insert into public.inbox_items (user_id, source, title, data)
  values ('11111111-1111-1111-1111-111111111111', 'test', 'A inbox', '{}'::jsonb);
insert into public.focus_sessions (user_id, id, kind, status, started_at, intended_duration_minutes, data)
  values ('11111111-1111-1111-1111-111111111111', 'cccccccc-cccc-cccc-cccc-cccccccccccc', 'focus', 'completed', now(), 25, '{}'::jsonb);
insert into public.captured_distractions (user_id, id, captured_at, data)
  values ('11111111-1111-1111-1111-111111111111', 'dddddddd-dddd-dddd-dddd-dddddddddddd', now(), '{}'::jsonb);
insert into public.alpha_feedback (user_id, category, message)
  values ('11111111-1111-1111-1111-111111111111', 'bug', 'A feedback');
insert into public.assistant_messages (user_id, id, role, content, created_at)
  values ('11111111-1111-1111-1111-111111111111', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 'user', 'A message', now());

set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"22222222-2222-2222-2222-222222222222","role":"authenticated"}', true);
select is((select count(*)::int from public.calendar_events), 0, 'cross-user calendar_events hidden');
select is((select count(*)::int from public.commitments), 0, 'cross-user commitments hidden');
select is((select count(*)::int from public.thoughts), 0, 'cross-user thoughts hidden');
select is((select count(*)::int from public.inbox_items), 0, 'cross-user inbox_items hidden');
select is((select count(*)::int from public.focus_sessions), 0, 'cross-user focus_sessions hidden');
select is((select count(*)::int from public.captured_distractions), 0, 'cross-user captured_distractions hidden');
select is((select count(*)::int from public.alpha_feedback), 0, 'cross-user alpha_feedback hidden');
select is((select count(*)::int from public.assistant_messages), 0, 'cross-user assistant_messages hidden');

-- deleting_at is server-only: owner cannot clear own tombstone -------------
select set_config('request.jwt.claims',
  '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}', true);
select throws_ok(
  $$update public.user_preferences set deleting_at = null
    where user_id = '11111111-1111-1111-1111-111111111111'$$,
  '42501', null, 'owner cannot update deleting_at (select-only grant)');
reset role;

-- Drift: RLS enabled on every user table -----------------------------------
select is((select count(*)::int from pg_class c
           join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relrowsecurity
             and c.relname in ('profiles','user_preferences','tasks','calendar_events',
               'commitments','thoughts','inbox_items','focus_sessions',
               'captured_distractions','alpha_feedback','assistant_messages',
               'google_calendar_connections','billing_customers',
               'student_verifications','ai_usage_counters')), 15,
          'RLS enabled on all 15 user tables');

-- Deletion cascade: removing auth user A leaves no workspace rows ----------
delete from auth.users where id = '11111111-1111-1111-1111-111111111111';
select is((select count(*)::int from public.tasks
           where user_id = '11111111-1111-1111-1111-111111111111'), 0,
          'auth deletion cascades to workspace rows');


select * from finish();
rollback;
