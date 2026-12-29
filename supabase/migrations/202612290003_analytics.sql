-- First-party, consent-gated product analytics + per-user AI usage/spend.
-- Events are allowlisted milestones only (lib/analytics.ts); no task
-- content, no email, no IP stored. Raw rows pruned after 13 months
-- (prune_analytics below; schedule via pg_cron/Supabase scheduled job).
create table if not exists public.product_events (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  session_id uuid not null,
  event text not null check (char_length(event) between 1 and 64),
  props jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists product_events_created_idx on public.product_events (created_at desc);
create index if not exists product_events_event_created_idx on public.product_events (event, created_at desc);
create index if not exists product_events_user_created_idx on public.product_events (user_id, created_at desc);
alter table public.product_events enable row level security;
revoke all on public.product_events from anon, authenticated, public;
grant select, insert, delete on public.product_events to service_role;

-- Per-user AI calls/tokens/estimated spend, one row per user per UTC day.
-- count = weighted quota units (vision = 3); calls = billed attempts.
alter table public.ai_usage_counters
  add column if not exists calls integer not null default 0,
  add column if not exists input_tokens bigint not null default 0,
  add column if not exists output_tokens bigint not null default 0,
  add column if not exists cost_micro_eur bigint not null default 0;

create or replace function public.record_ai_usage(
  p_user_id uuid, p_units integer, p_input_tokens bigint,
  p_output_tokens bigint, p_cost_micro_eur bigint
) returns void
language sql security definer set search_path = public as $$
  insert into public.ai_usage_counters as c
    (user_id, day, count, calls, input_tokens, output_tokens, cost_micro_eur)
  values (p_user_id, (now() at time zone 'utc')::date,
    greatest(p_units,0), 1, greatest(p_input_tokens,0),
    greatest(p_output_tokens,0), greatest(p_cost_micro_eur,0))
  on conflict (user_id, day) do update set
    count = c.count + excluded.count,
    calls = c.calls + 1,
    input_tokens = c.input_tokens + excluded.input_tokens,
    output_tokens = c.output_tokens + excluded.output_tokens,
    cost_micro_eur = c.cost_micro_eur + excluded.cost_micro_eur;
$$;
revoke all on function public.record_ai_usage(uuid,integer,bigint,bigint,bigint) from anon, authenticated, public;
grant execute on function public.record_ai_usage(uuid,integer,bigint,bigint,bigint) to service_role;

create or replace function public.prune_analytics() returns void
language sql security definer set search_path = public as $$
  delete from public.product_events where created_at < now() - interval '13 months';
  delete from public.ai_usage_counters where day < (now() at time zone 'utc')::date - interval '13 months';
$$;
revoke all on function public.prune_analytics() from anon, authenticated, public;
grant execute on function public.prune_analytics() to service_role;
