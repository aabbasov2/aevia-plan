# Aevia production runbook (package-ready, external steps labelled)

## Supabase (external dashboard — Aziz, with approval)
1. Apply all migrations incl. 202612270001 to plan-alpha (eu-west-1); reconcile live-schema drift first (live tables differed from repo migrations 27 Dec).
2. Auth: Site URL https://aeviaplan.com (canonical app URL TBD), redirects /auth/callback + /auth/confirm origins, signups ON only at beta gate, password >=12, Confirm email ON.
3. SMTP Resend (verified domain): smtp.resend.com:465, sender hello@aeviaplan.com, API key sending-only (never in chat/repo), templates include {{ .Token }} + link, raise email rate limit, E2E test.
4. Google sign-in provider basic scopes only; Calendar separate incremental consent, verification filed early or Connect hidden.
5. Backups: Pro before external beta/public (daily 7d), daily encrypted pg_dump export + quarterly restore drill; PITR when paying users.
6. RLS proof: scripts/verify-rls.mjs with two throwaway accounts + anon; all user tables + google_calendar_connections deny + billing/student/ai counters.

## Env (production)
Supabase URL/publishable, SUPABASE_SERVICE_ROLE_KEY (server only, deletion/Google), OPENAI_API_KEY + DPA/ZDR-or-MAM application + spend ceiling/alerts, Google client/secret/redirect/encryption key, UPSTASH_REDIS_REST_URL/TOKEN (shared limiter), NEXT_PUBLIC_TURNSTILE_SITE_KEY (CAPTCHA site key; secret goes in Supabase Auth dashboard, not app env), AI_MONTHLY_SPEND_CEILING_EUR (default 50) + AI_SPEND_ALERT_WEBHOOK_URL, NEXT_PUBLIC_PLAUSIBLE_DOMAIN (consent-first), Stripe keys/prices only at paid launch.

## Legal/billing external blockers
Publishable postal address/phone, OÜ vs personal + Wise contract check, lawyer privacy/terms/withdrawal/liability, accountant VAT/OSS, landing footer About/Privacy/Terms/Accessibility/Contact + remove "Join private alpha", OpenAI ZDR/MAM + EU residency eligibility verify + calendar-context minimisation audit.

## Release gate
npm run check, preview deploy smoke + auth E2E cross-device, RLS script pass, 5 working-student unassisted test, rollback identified. No ads until activation >=30% signup->first plan and D7 >=20% measured.

## AI cost/abuse (Patch 4)
- Caps: Free 15/mo (5/day), Student 150/20, Plus 300/30 fair-use, vision x3, single 10/min AI burst bucket. Counters in Upstash (`aevia:ai:*`); without Upstash env they are per-instance memory — set the env before public signup/ads.
- Ceiling: `AI_MONTHLY_SPEND_CEILING_EUR` (default €50) + daily guard monthly/10; at 100% AI routes 503, core planning unaffected. Cost estimates use conservative provider-doc rates; reconcile with OpenAI usage dashboard. Alerts at 50/80/100% via console + optional webhook — wire a monitored target.
- CAPTCHA: Turnstile tokens are single-use and verified by Supabase Auth. Enable Auth -> Bot and Abuse Protection with the Turnstile secret AND set the site key, together. Signup resend-code has no widget (Supabase rate limits cover it); reset resend re-verifies.
- Tier lookup reads billing_customers/student_verifications (RLS own-row); missing migration/rows = Free caps for everyone.
