# Aevia Plan

**You know the what. Aevia finds the when.**

Aevia is an AI-assisted planner that turns tasks, deadlines and fixed commitments into a realistic day — then helps recover the plan when life changes.

## MVP scope

The clean MVP is intentionally focused on:

- **Today** — plan health, timeline, tasks, focus sessions and Aevia AI
- **Tasks** — capture work with effort and deadlines
- **Calendar** — schedule, import ICS/screenshots, resolve conflicts, optional Google Calendar sync
- **Thoughts** — quick capture that can become work later
- **Aevia AI** — plain-language task capture, planning help and day recovery

Commitments, Projects and Inbox code remains in the repository, but those surfaces are not part of the MVP navigation.

## Stack

- Next.js 15.5, React 19, TypeScript and Tailwind CSS
- Zustand for client state, with account-scoped local persistence
- Supabase Auth and Postgres with row-level security
- OpenAI (GPT-6 Luna) for AI interpretation
- Optional Google Calendar OAuth sync with encrypted refresh tokens

## Local setup

Requirements: Node.js 22+ and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Fill `.env.local` with your Supabase project URL and publishable key. Add `OPENAI_API_KEY` for AI features. Google Calendar variables are optional; see [docs/google-calendar-setup.md](docs/google-calendar-setup.md).

Apply every file in `supabase/migrations/` to the Supabase project, in filename order. For local Supabase development, `supabase/config.toml` enables email signup with confirmations.

### Hosted Supabase auth settings

For a public deployment, configure in Supabase:

1. Authentication → Providers → Email: enable email/password sign-in and sign-up.
2. Enable email confirmations.
3. Set the Site URL to the production origin, for example `https://aeviaplan.com`.
4. Add redirect URLs for each environment:
   - `https://aeviaplan.com/auth/callback`
   - `http://localhost:3000/auth/callback`
5. Set a password policy of at least 12 characters.
6. Enable “Require current password when changing password.”

## Checks

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Or run the full local gate:

```sh
npm run check
```

CI runs the same lint, typecheck, test and build steps on pushes and pull requests.

## Deployment

Set the variables from `.env.example` in the deployment environment. Never expose `OPENAI_API_KEY`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_TOKEN_ENCRYPTION_KEY` or `SUPABASE_SERVICE_ROLE_KEY` with a `NEXT_PUBLIC_` prefix.

Before advertising or inviting public users, work through [LAUNCH_CHECKLIST.md](LAUNCH_CHECKLIST.md).

## Project notes

- `ALPHA_SETUP.md` documents the earlier private two-founder alpha and its security verification. It is retained as history; the MVP now has public signup.
- `AI_SETUP.md` documents OpenAI setup.
- The pitch deck remains at `/pitch` behind authentication and is not part of the public funnel.
