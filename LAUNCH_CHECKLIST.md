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
- [ ] Row-level security is verified with two separate test accounts.
- [ ] Database backups/PITR are enabled at the level the launch requires.
- [ ] Account/data deletion process is documented and a named owner can execute it.

## AI and calendar integrations

- [ ] Production `GROQ_API_KEY` is set server-side and AI task/command/recovery flows work.
- [ ] Groq spend alerts and a monthly cost ceiling are set.
- [ ] AI route rate limits are reviewed for expected traffic; move to a shared limiter if running multiple instances at scale.
- [ ] Google Calendar OAuth consent screen, authorized domains and production redirect URI are configured.
- [ ] Google verification status is sufficient for the intended public audience, or Google sync is clearly beta-gated.
- [ ] ICS import and calendar screenshot import are tested with real-world files.

## Trust, legal and support

- [ ] Privacy Policy and Terms are reviewed for the actual operating entity and jurisdiction.
- [ ] A monitored support/privacy contact route is published on aeviaplan.com.
- [ ] Cookie/analytics consent is implemented if analytics or advertising pixels are added.
- [ ] Data-processing terms with Supabase, Groq, Google and the hosting provider are understood.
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
