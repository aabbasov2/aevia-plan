-- Private-launch waitlist (Aziz's order, 2 Jan 2027): while production is
-- gated, the public landing page captures email addresses for launch
-- notification. Emails only, plus which surface captured them. Written
-- exclusively by the service role from /api/waitlist; RLS is enabled with
-- NO policies, so anon/authenticated clients can neither read nor write.
create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null unique check (char_length(email) between 3 and 320),
  source text not null default 'landing' check (char_length(source) between 1 and 32),
  created_at timestamptz not null default now()
);
alter table public.waitlist enable row level security;
revoke all on public.waitlist from anon, authenticated, public;
grant select, insert on public.waitlist to service_role;
