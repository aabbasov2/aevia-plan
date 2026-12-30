-- Student verification flow: emailed 6-digit code (HMAC hash only, never the
-- code), 15-minute expiry, attempt counter, resend stamp, and the free
-- semester end kept separate from the 12-month verification expiry so the
-- paid semester can be bought after the free one ends.
alter table public.student_verifications
  add column if not exists code_hash text,
  add column if not exists code_expires_at timestamptz,
  add column if not exists code_attempts integer not null default 0,
  add column if not exists code_sent_at timestamptz,
  add column if not exists free_semester_ends_at timestamptz;

-- Users may read their own verification state, never the code material:
-- replace the table-wide select grant with safe columns only.
revoke select on public.student_verifications from authenticated;
grant select (user_id, university_email, institution_domain, status,
  verified_at, expires_at, created_at, free_semester_ends_at)
  on public.student_verifications to authenticated;
grant select, insert, update, delete on public.student_verifications to service_role;
