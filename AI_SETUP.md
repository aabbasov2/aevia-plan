# Aevia AI setup

1. In the OpenAI Platform dashboard, create a dedicated **Aevia** project and
   set its monthly budget / hard usage limit (launch guard: alert at €50,
   hard stop above it — the app also enforces `AI_MONTHLY_SPEND_CEILING_EUR`,
   default €50).
2. Create a project API key and set `OPENAI_API_KEY=...` in `.env.local`
   (server-only; never `NEXT_PUBLIC_`, never commit `.env.local`).
3. Restart the Aevia development server.

Aevia runs all AI routes on **GPT-6 Luna** (`gpt-6-luna`, $0.10/$0.50 per 1M
input/output tokens, cached input $0.01 — verified 2026-12-30), including
calendar screenshot import (Luna accepts image input). Reasoning defaults to
`none` for extraction routes; GPT-6.1 Terra ($1/$5) is the quality escalation
tier only where Luna is proven insufficient, never an automatic fallback.
At most two billed attempts per user request; every attempt is cost-recorded
against the €50/month ceiling in `lib/ai-spend.ts`.

Privacy: API data is not used to train OpenAI models. Abuse-monitoring logs
may keep prompts/responses up to 30 days unless OpenAI approves Zero Data
Retention / Modified Abuse Monitoring. EU data residency
(`OPENAI_BASE_URL=https://eu.api.openai.com/v1`, +10% token price) requires
that approval plus a Modified Retention amendment — apply via OpenAI sales
before claiming EU processing in privacy copy.
