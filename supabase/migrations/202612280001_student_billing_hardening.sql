-- 6A hardening, idempotent: safe whether or not 202612270001 already ran
-- anywhere with the old for-all student policy / missing grants / no FK.
drop policy if exists "users manage own student verification" on public.student_verifications;
drop policy if exists "users read own student verification" on public.student_verifications;
create policy "users read own student verification" on public.student_verifications for select to authenticated using((select auth.uid())=user_id);
revoke all on public.billing_customers, public.student_verifications, public.ai_usage_counters from anon, public;
revoke insert, update, delete on public.billing_customers, public.student_verifications from authenticated;
revoke all on public.ai_usage_counters from authenticated;
grant select on public.billing_customers, public.student_verifications to authenticated;
grant select, insert, update, delete on public.billing_customers, public.student_verifications, public.ai_usage_counters to service_role;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ai_usage_counters_user_id_fkey'
      and conrelid = 'public.ai_usage_counters'::regclass
  ) then
    delete from public.ai_usage_counters c
      where not exists (select 1 from auth.users u where u.id = c.user_id);
    alter table public.ai_usage_counters
      add constraint ai_usage_counters_user_id_fkey
      foreign key (user_id) references auth.users(id) on delete cascade;
  end if;
end $$;
