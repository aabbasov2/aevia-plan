-- Billing/student verification records (no card data; Stripe/customer ids only when billing enabled)
create table if not exists public.billing_customers(user_id uuid primary key references auth.users(id) on delete cascade, plan text not null default 'free' check(plan in ('free','student','plus')), stripe_customer_id text, stripe_subscription_id text, status text not null default 'none', current_period_end timestamptz, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table if not exists public.student_verifications(user_id uuid primary key references auth.users(id) on delete cascade, university_email text not null, institution_domain text not null, status text not null default 'pending' check(status in ('pending','verified','expired','rejected')), verified_at timestamptz, expires_at timestamptz, created_at timestamptz not null default now());
alter table public.billing_customers enable row level security;
alter table public.student_verifications enable row level security;
drop policy if exists "users read own billing" on public.billing_customers;
create policy "users read own billing" on public.billing_customers for select to authenticated using((select auth.uid())=user_id);
-- 6A: select-own only. Writes are service-role only (server-side verification
-- flow); a for-all policy let users self-verify into the student tier.
drop policy if exists "users manage own student verification" on public.student_verifications;
drop policy if exists "users read own student verification" on public.student_verifications;
create policy "users read own student verification" on public.student_verifications for select to authenticated using((select auth.uid())=user_id);
-- Shared AI quota / rate limit counters (service-role only; no policies = deny authenticated/anon)
create table if not exists public.ai_usage_counters(user_id uuid not null references auth.users(id) on delete cascade, day date not null, count integer not null default 0, primary key(user_id,day));
alter table public.ai_usage_counters enable row level security;
-- Explicit grants (do not rely on project default privileges)
revoke all on public.billing_customers, public.student_verifications, public.ai_usage_counters from anon, public;
revoke insert, update, delete on public.billing_customers, public.student_verifications from authenticated;
revoke all on public.ai_usage_counters from authenticated;
grant select on public.billing_customers, public.student_verifications to authenticated;
grant select, insert, update, delete on public.billing_customers, public.student_verifications, public.ai_usage_counters to service_role;
