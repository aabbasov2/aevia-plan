-- Billing mode / livemode guard (Money P0, 2026-12-30).
--
-- Problem: billing_customers had no test/live marker. A row written during
-- test billing (cus_/sub_/pi_ ids that exist only in Stripe test mode)
-- poisoned live mode: checkout/portal/withdraw/delete reused ids that do
-- not exist live ("No such customer" 502 forever), and a test-mode webhook
-- could write live entitlements.
--
-- Fix in code (this migration is only the schema half):
--   * webhook rejects events whose livemode != configured mode;
--   * checkout/portal/status/withdraw quarantine explicit mode-mismatch
--     rows (ignore ids, fresh customer, no entitlement presentation);
--   * every webhook write stamps billing_mode + last_stripe_event_at.
-- Code tolerates this migration not being applied yet (column fallbacks),
-- but apply it BEFORE first real payment so stamping actually happens.
--
-- BACKFILL / QUARANTINE / PURGE PLAN (manual, evidence-first — do NOT
-- blind-backfill; this file intentionally contains no data writes):
--   1. Audit unknown rows:
--        select plan, status, count(*), min(created_at), max(created_at)
--        from public.billing_customers
--        where billing_mode is null and stripe_customer_id is not null
--        group by plan, status;
--        select user_id, plan, status, stripe_customer_id,
--               stripe_subscription_id, created_at
--        from public.billing_customers
--        where billing_mode is null and stripe_customer_id is not null
--        order by created_at;
--   2. For each such row, verify the customer id in the Stripe Dashboard:
--      search it in LIVE mode, then in TEST mode (toggle "Test mode").
--      - Exists live only  -> update ... set billing_mode='live' where user_id=...
--      - Exists test only  -> QUARANTINE: set billing_mode='test'. Code then
--        ignores its ids/entitlement in live and checkout mints a fresh
--        live customer. Do not delete the row (audit trail).
--      - Exists in neither -> PURGE ids only, keep the row:
--        update public.billing_customers
--           set stripe_customer_id=null, stripe_subscription_id=null,
--               stripe_payment_intent_id=null, plan='free', status='canceled'
--         where user_id=...;
--      - Rows with no Stripe ids at all need no action (null mode is inert).
--   3. Re-run step 1: zero null-mode rows with Stripe ids = done. Any row
--      left null is treated as legacy-unknown by code (ids tried once,
--      self-healed on "No such customer"), never as proven-live.
--      LAUNCH GATE (H3): this audit is not optional and code cannot
--      substitute for it — a legacy null-mode row still grants its plan
--      at entitlement points, because only the Dashboard can prove
--      which mode its ids belong to. Do not take the first real payment
--      until step 1 returns zero rows AND the counts are recorded.
--      What code does cover: explicit test/live rows are quarantined on
--      mode mismatch, and when BILLING_TEST_MODE is unset/garbage
--      (configured mode unknown) explicit-mode rows grant nothing in
--      api-guard/status (fail closed). BILLING_TEST_MODE must be set
--      explicitly ('true'/'false') in every deployed environment.
--   4. Going forward: never run test billing against the prod Supabase
--      project. Test rehearsals use test keys + this column, or a separate
--      Supabase project.

alter table public.billing_customers
  add column if not exists billing_mode text
    check (billing_mode in ('test', 'live')),
  add column if not exists last_stripe_event_at timestamptz,
  -- H4/H6: interval + amount actually paid for the latest payment,
  -- stamped by the webhook; withdrawal refund maths and PI resolution
  -- are scoped/bounded by these instead of assuming yearly/list price.
  add column if not exists billing_interval text
    check (billing_interval in ('month', 'year', 'semester')),
  add column if not exists last_paid_amount_cents integer
    check (last_paid_amount_cents >= 0),
  -- H5: withdrawal state guard. The planned refund (PI + amount) is
  -- persisted before refunding and the refund id recorded immediately
  -- after, so a retry after partial failure resumes instead of
  -- double-refunding. Cleared/overwritten by the next purchase's
  -- withdrawal; a recorded refund id only ever matches its own PI.
  add column if not exists withdrawal_refund_id text,
  add column if not exists withdrawal_refund_amount_cents integer
    check (withdrawal_refund_amount_cents >= 0),
  add column if not exists withdrawal_payment_intent_id text;

comment on column public.billing_customers.billing_mode is
  'Stripe mode that wrote the stored ids: test|live; null = legacy row predating 202612300002, verify in Dashboard before trusting ids.';
comment on column public.billing_customers.last_stripe_event_at is
  'Stripe event.created of the last applied webhook for this row (staleness audit).';
comment on column public.billing_customers.billing_interval is
  'Interval of the latest paid plan: month|year|semester (webhook-stamped).';
comment on column public.billing_customers.last_paid_amount_cents is
  'Amount actually paid for the latest payment, cents (webhook-stamped).';
comment on column public.billing_customers.withdrawal_refund_id is
  'Stripe refund id of a completed/in-progress withdrawal for withdrawal_payment_intent_id (H5 retry guard).';

-- RLS/grants unchanged: table-level select-own + service-role writes from
-- 202612270001 already cover new columns.
