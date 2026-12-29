-- Stripe webhook idempotency (TEST-mode scaffolding 2026-12-29).
-- Service-role only: no client policies, RLS on, grants revoked.
create table if not exists public.stripe_events (
  id text primary key,
  type text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from anon, authenticated, public;
grant select, insert, delete on public.stripe_events to service_role;
