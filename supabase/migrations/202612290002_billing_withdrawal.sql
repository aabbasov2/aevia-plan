-- Withdrawal flow columns: payment reference + paid-at for the EU 14-day
-- window and proportionate refund calculation.
alter table public.billing_customers
  add column if not exists stripe_payment_intent_id text,
  add column if not exists current_period_start timestamptz,
  add column if not exists last_paid_at timestamptz;
