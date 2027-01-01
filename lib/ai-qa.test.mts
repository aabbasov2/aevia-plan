import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Source guards for overnight-QA AI-lane fixes (30 Dec 2026). The routes
// need Next/Supabase mocks, so these pin the exact regressions: unusable
// model output burning quota, estimate-task double-releasing the spend
// reserve, and provider timeouts outliving the route budget.

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const interpretTask = read("../app/api/ai/interpret-task/route.ts");
const interpretDisruption = read("../app/api/ai/interpret-disruption/route.ts");
const interpretCommand = read("../app/api/ai/interpret-command/route.ts");
const estimateTask = read("../app/api/ai/estimate-task/route.ts");
const provider = read("./ai-provider.ts");
const importCalendar = read("../app/api/ai/import-calendar/route.ts");
const onboarding = read("../app/onboarding/page.tsx");

function refundCount(source: string) {
  return source.match(/await reservation\.refund\(\)/g)?.length ?? 0;
}

test("interpret routes refund quota on empty/unverifiable model output", () => {
  // Provider-error + catch refunds plus every unusable-200 return.
  // Disruption validation consolidated into lib/ai-parse.ts
  // (validateDisruption), so its per-branch refunds collapsed to one
  // validator-failure refund — behaviour pinned in ai-parse.test.mts.
  assert.ok(refundCount(interpretTask) >= 5, `interpret-task refunds: ${refundCount(interpretTask)}`);
  assert.ok(refundCount(interpretDisruption) >= 4, `interpret-disruption refunds: ${refundCount(interpretDisruption)}`);
  assert.match(interpretDisruption, /validateDisruption\(parsed/);
  assert.ok(refundCount(interpretCommand) >= 8, `interpret-command refunds: ${refundCount(interpretCommand)}`);
  assert.ok(refundCount(importCalendar) >= 4, `import-calendar refunds: ${refundCount(importCalendar)}`);
  for (const source of [interpretTask, interpretDisruption, interpretCommand]) {
    assert.doesNotMatch(source, /if \(!text\) return NextResponse\.json/);
  }
});

test("estimate-task never double-releases the spend reserve", () => {
  assert.match(estimateTask, /onSpendRecorded: markSpendRecorded/);
  assert.match(estimateTask, /markSpendRecorded = r\.markSpendRecorded/);
  assert.match(estimateTask, /if \(spendRecorded\) return; try \{ await releaseAiSpendReserve/);
});

test("ai provider timeout budget fits route maxDuration; timer covers body read", () => {
  // Text routes maxDuration=30 (2 attempts), vision import 60, extract
  // (syllabus) 120 — the ternary must keep every kind's 2 attempts
  // inside its route budget.
  assert.match(provider, /kind === "vision" \? 25_000 : kind === "extract" \? 50_000 : 12_000/);
  const importSyllabus = read("../app/api/ai/import-syllabus/route.ts");
  assert.match(importSyllabus, /maxDuration = 120/);
  assert.match(provider, /if \(controller\.signal\.aborted\) throw error;/);
  const fetchAt = provider.indexOf("response = await fetch");
  const bodyAt = provider.indexOf("responseBody = await response.json()");
  const clearAt = provider.indexOf("clearTimeout(timer)");
  assert.ok(fetchAt > 0 && bodyAt > fetchAt && clearAt > bodyAt,
    "abort timer must stay armed until the body is read");
});

test("estimate-task malformed origin / null body cannot 500 the signup path", () => {
  assert.match(estimateTask, /try \{ originHost = origin \? new URL\(origin\)\.host : ""; \} catch/);
  assert.match(estimateTask, /body = \(JSON\.parse\(rawBody\) as typeof body\) \?\? \{\}/);
});

test("F4: anon estimate sub-ceiling, turnstile hook, no hardcoded free plan", () => {
  assert.match(estimateTask, /reserveAiSpend\(\{ scope: "anon"/);
  assert.match(estimateTask, /verifyTurnstileToken/);
  assert.match(estimateTask, /trustedClientIp/);
  assert.doesNotMatch(estimateTask, /plan: "free"/);
  assert.match(estimateTask, /isUsableEstimateOutput/);
  assert.match(estimateTask, /capEstimate/);
});

test("F4: clients send stable idempotency keys via aiFetch, never per-click", () => {
  assert.doesNotMatch(onboarding, /estimate-\$\{Date\.now\(\)\}/);
  assert.match(onboarding, /aiFetch\("\/api\/ai\/estimate-task"/);
});
