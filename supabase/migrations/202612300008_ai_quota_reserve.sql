-- DB-backed AI quota enforcement counters (30 Dec 2026).
--
-- Problem: AI quota + the EUR 50 spend ceiling were enforced on
-- Upstash Redis counters, with a per-instance in-memory fallback.
-- Upstash was never provisioned in production, so enforcement ran on
-- the AI_ALLOW_MEMORY_COUNTERS emergency bridge: every serverless
-- instance kept its own counters and every cap (per-user quota,
-- idempotency, refund budget, global ceiling) multiplied by the
-- instance count.
--
-- Fix: a generic key/value counter table in Postgres with atomic
-- RPCs that mirror the CounterStore contract in
-- lib/shared-rate-limit.ts (increment sets expiry only on creation,
-- decrement floors at 0, expired rows read as absent). The keys are
-- the exact strings lib/ai-quota.ts and lib/ai-spend.ts already use
-- (aevia:ai:quota:*, aevia:ai:spend:*, aevia:ai:idem:*,
-- aevia:ai:refunds:*), so enforcement semantics do not change — only
-- the store becomes global. The durable per-user ledger
-- (ai_usage_counters / record_ai_usage) is untouched and remains the
-- display source for Membership.
--
-- DEPLOY ORDER (hard gate): apply this migration to a project BEFORE
-- deploying app code that selects the DB store. The app fails closed
-- (AI 503) when the RPCs are missing or the DB is unreachable — by
-- design — so code-first deployment takes AI down. Staging first,
-- then production, per the runbook.

create table if not exists public.ai_counter_store (
  counter_key text primary key,
  value bigint not null default 0,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now()
);
create index if not exists ai_counter_store_expires_idx
  on public.ai_counter_store (expires_at);
alter table public.ai_counter_store enable row level security;
revoke all on public.ai_counter_store from anon, authenticated, public;
grant select, insert, update, delete on public.ai_counter_store to service_role;

-- Atomic add; expiry is set only when the row is created or has
-- already expired (re-expiring on every call would keep a bucket
-- alive forever, matching the Upstash store's contract). The single
-- upsert statement takes the row lock, so concurrent increments from
-- many app instances serialize and can never lose an update.
create or replace function public.ai_counter_increment(
  p_key text, p_amount bigint, p_ttl_seconds integer
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_value bigint;
  v_ttl interval := make_interval(secs => greatest(p_ttl_seconds, 0));
begin
  insert into public.ai_counter_store as c (counter_key, value, expires_at, updated_at)
  values (p_key, p_amount, now() + v_ttl, now())
  on conflict (counter_key) do update set
    value = case
      when c.expires_at <= now() then p_amount
      else c.value + p_amount
    end,
    expires_at = case
      when c.expires_at <= now() then now() + v_ttl
      else c.expires_at
    end,
    updated_at = now()
  returning c.value into v_value;
  return v_value;
end $$;

-- Atomic subtract floored at 0; expired/missing rows are a no-op.
create or replace function public.ai_counter_decrement(
  p_key text, p_amount bigint
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_value bigint;
begin
  update public.ai_counter_store
  set value = greatest(0, value - greatest(p_amount, 0)), updated_at = now()
  where counter_key = p_key and expires_at > now()
  returning value into v_value;
  return coalesce(v_value, 0);
end $$;

-- Current value, or null when the row is missing/expired.
create or replace function public.ai_counter_get(p_key text)
returns bigint
language sql security definer set search_path = public as $$
  select value from public.ai_counter_store
  where counter_key = p_key and expires_at > now();
$$;

-- Housekeeping: drop expired rows (safe to schedule alongside
-- prune_analytics; unscheduled rows are still read as absent).
create or replace function public.prune_ai_counter_store() returns void
language sql security definer set search_path = public as $$
  delete from public.ai_counter_store where expires_at <= now();
$$;

revoke all on function public.ai_counter_increment(text, bigint, integer) from anon, authenticated, public;
revoke all on function public.ai_counter_decrement(text, bigint) from anon, authenticated, public;
revoke all on function public.ai_counter_get(text) from anon, authenticated, public;
revoke all on function public.prune_ai_counter_store() from anon, authenticated, public;
grant execute on function public.ai_counter_increment(text, bigint, integer) to service_role;
grant execute on function public.ai_counter_decrement(text, bigint) to service_role;
grant execute on function public.ai_counter_get(text) to service_role;
grant execute on function public.prune_ai_counter_store() to service_role;
