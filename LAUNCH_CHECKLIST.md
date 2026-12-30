# Aevia MVP launch checklist

Use this before advertising or sending public traffic to Aevia. Code readiness is not the same as launch readiness: hosted auth, legal contact details, analytics and support must also be real.

## Product funnel

- [ ] Production domain points to this app, and `/` shows the public landing page.
- [ ] Landing CTA creates an account; confirmation email arrives and `/auth/callback` signs the user in.
- [ ] Password reset email arrives and `/reset-password` works end to end.
- [ ] A new user with no data sees the Today onboarding card and can create a first task/event.
- [ ] Sign-in, sign-out and session expiry behave correctly on desktop and mobile.
- [ ] Decide and confirm the beta offer: free, freemium or paid. Landing copy currently says free during MVP beta.

## Supabase and data safety

- [ ] All migrations in `supabase/migrations/` are applied to the production project.
- [ ] Hosted Supabase email signup and confirmations are enabled.
- [ ] Site URL and `/auth/callback` redirect URLs match every deployed origin.
- [ ] Password policy requires at least 12 characters.
- [ ] Supabase email templates (Confirm signup + Reset password) include the 6-digit code `{{ .Token }}` — the in-app code screens verify via `verifyOtp`; without the token in the template, users only get a link. Keep the confirmation/reset links in the templates too so old links keep working.
- [ ] Google provider is enabled in Supabase Auth (Authentication → Providers → Google) with a Google OAuth client whose redirect URI is the Supabase callback; sign-in uses basic scopes only and must not request Calendar access.
- [ ] Custom SMTP is configured in Supabase (built-in sender is rate-limited/testing only) and auth emails pass SPF/DKIM for the sending domain.
- [ ] Row-level security is verified with two separate test accounts.
- [ ] Database backups/PITR are enabled at the level the launch requires.
- [ ] Account/data deletion process is documented and a named owner can execute it.

## AI and calendar integrations

- [ ] Production `OPENAI_API_KEY` is set server-side and AI task/command/recovery flows work.
- [ ] OpenAI spend alerts and a monthly cost ceiling are set. (Code: `AI_MONTHLY_SPEND_CEILING_EUR` default €50 + daily guard + 50/80/100% alert hook; external: set env, wire a monitored `AI_SPEND_ALERT_WEBHOOK_URL`, confirm OpenAI project budget limit + ZDR/MAM status.)
- [ ] AI route rate limits are reviewed for expected traffic; move to a shared limiter if running multiple instances at scale. (Code: single 10/min AI bucket + tier caps Free 15/Student 150/Plus 300 per month via Upstash counters; external: create Upstash + set env, or caps are per-instance.)
- [ ] Google Calendar OAuth consent screen, authorized domains and production redirect URI are configured.
- [ ] Google verification status is sufficient for the intended public audience, or Google sync is clearly beta-gated.
- [ ] ICS import and calendar screenshot import are tested with real-world files.

## Trust, legal and support

- [ ] Privacy Policy and Terms are reviewed for the actual operating entity and jurisdiction.
- [ ] A monitored support/privacy contact route is published on aeviaplan.com.
- [ ] Cookie/analytics consent is implemented if analytics or advertising pixels are added.
- [ ] Data-processing terms with Supabase, OpenAI, Google and the hosting provider are understood.
- [ ] Status/support process exists for sign-in, sync and data-loss reports.

## Measurement before ad spend

- [ ] Analytics records landing view → signup started → account confirmed → first task/event → first plan → day-7 return.
- [ ] Advertising UTMs survive the landing-to-signup flow.
- [ ] Activation and retention thresholds for scaling spend are written down.
- [ ] Error monitoring and uptime alerts notify a named owner.
- [ ] A capped first ad test has one audience, one promise, one channel and a kill threshold based on cost per activated user.

## Release gate

- [ ] `npm run check` passes on the release commit.
- [ ] Production build is deployed from the reviewed commit.
- [ ] Smoke test passes: landing, signup, confirmation, sign-in, Today, task creation, calendar, AI command, sign-out.
- [ ] Rollback deployment is identified before public traffic starts.

## Privacy, legal identity and accessibility (added 27 Dec 2026)

- [ ] Operator is Aziz Abbasov personally (confirmed 27 Dec 2026); insert publishable postal address and monitored privacy/accessibility email into Privacy Policy and Accessibility page; remove beta placeholder wording.
- [ ] Confirm Supabase, Vercel, OpenAI and Google data-processing terms, subprocessors, regions and EEA transfer safeguards; update Privacy Policy recipients/transfers section with final facts.
- [ ] Decide analytics/cookie approach before adding any tracker: no non-essential cookies before consent; consent withdrawal as easy as giving it.
- [ ] Link Privacy, Terms and Accessibility from aeviaplan.com landing footer and signup flow; keep the existing landing page as the public face.
- [ ] Accessibility audit against WCAG 2.2 AA / EN 301 549 principles: keyboard-only signup/signin/Today/calendar, screen reader labels, focus order, contrast, 200% zoom/reflow, reduced motion, error identification.
- [ ] Fix known calendar/planning accessibility limitations or provide equivalent keyboard/text alternatives; update Accessibility statement with audit date and remaining issues.
- [ ] Note EAA position: covered e-commerce services since 28 June 2025; microenterprise service exemption may apply, but Aevia targets the underlying principles regardless.


## Gap-closure package (27 Dec 2026, local)
- [x] Server account deletion route (workspace + Google + Auth identity), Settings wired.
- [x] Consent-first analytics (Plausible, allowlisted no-PII events, reject equal).
- [x] Shared limiter via Upstash REST when configured (memory fallback local), Turnstile CAPTCHA on signup + password reset (verified by Supabase Auth; dashboard enablement is the launch gate below).
- [x] Legal pages: 18+, analytics, retention/deletion, Google Limited Use/screenshot, pricing/student/no-auto-charge/withdrawal wording.
- [x] Billing/student schema + plan catalogue (checkout disabled until Stripe/VAT/withdrawal external setup).
- [x] Supabase/Google/RLS runbook + scripts/verify-rls.mjs (throwaway accounts).
- [ ] External only: dashboard config/SMTP/Google verification, postal address/OÜ/Wise, lawyer/accountant, Stripe/VAT, RLS run on live project, 5-student test.

## Patch 4 — AI cost/abuse (27 Dec 2026, local)
- [x] Tier AI caps enforced server-side (Free 15/mo + 5/day, Student 150/20, Plus 300/30 fair-use; vision = 3; refund on provider error; spec-shaped 429). Plan resolved from billing_customers/student_verifications, Free on lookup failure.
- [x] Single aggregate AI burst bucket 10/min/user, fail-closed when Upstash configured but down; limiter EXPIRE-on-first only.
- [x] Global spend ceiling env (default €50/mo, daily = monthly/10), per-attempt cost recording (no prompt content), 50/80/100% alert hook, honest 503 at ceiling; core planning unaffected.
- [x] Routing: GPT-6 Luna text + vision, max 2 billed attempts/request, no 4xx retry; all AI routes share lib/ai-provider.ts.
- [ ] External: Upstash account/keys in prod env (else caps per-instance); Turnstile keys + Supabase Auth CAPTCHA enabled with matching secret (else signup/reset unprotected); alert webhook monitored; confirm ceiling € start + Plus fair-use vs "unlimited" copy; apply billing/student migration so tier lookup sees paid/student rows.
