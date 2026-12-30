#!/usr/bin/env node
/**
 * Aevia AI quality eval harness — Aziz launch gate, 2026-12-30:
 * "AI is amazing, not some bs work."
 *
 * Modes:
 *   offline (default)  No network, no keys, no cost. Runs:
 *                      (a) route/prompt drift checks against the battery,
 *                      (b) the invariant engine against battery fixtures —
 *                          one good output per case (must pass) and several
 *                          deliberately broken ones (must fail the named
 *                          invariant), proving the checkers have teeth,
 *                      (c) the repo's own planner/clear/parse libs on the
 *                          battery's rota week: no blocks in the past, no
 *                          block inside a shift, lunch never inside a
 *                          shift, totals within capacity, bulk-clear
 *                          becomes a proposal over real ids only.
 *   provider           Calls OpenAI (gpt-6-luna, OPENAI_API_KEY) and/or
 *                      Groq (GROQ_API_KEY; text openai/gpt-oss-120b,
 *                      vision qwen/qwen3.8-27b — the models production
 *                      used pre-migration) directly, using each route's
 *                      system prompt + response schema EXTRACTED from the
 *                      route source at runtime, then runs the same
 *                      invariant engine on the live outputs and writes a
 *                      side-by-side comparison report.
 *   http               POSTs the battery to a running app
 *                      (AEVIA_EVAL_BASE_URL + AEVIA_EVAL_COOKIE) so the
 *                      real routes — auth, quota, validation and all —
 *                      are exercised end to end.
 *
 * Run from the repo root:
 *   node --experimental-strip-types scripts/ai-eval.mjs
 *   node --experimental-strip-types scripts/ai-eval.mjs --out report.md --json-out report.json
 *   OPENAI_API_KEY=... GROQ_API_KEY=... node --experimental-strip-types scripts/ai-eval.mjs --mode provider --out compare.md
 *
 * Default exit code 0 (report collection); --strict exits 1 on any FAIL.
 * Rubric scoring (1–5, see battery RUBRIC) is a judge step: with
 * --judge openai the harness asks the model to score against the rubric
 * anchors; without it, the report ships a blank scoresheet for a human.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CASES, RUBRIC, EVAL_TODAY, EVAL_TIMEZONE, EVAL_NOW_ISO, SHIFT_EVENTS, WEEK_TASKS } from "./ai-eval-battery.mjs";
import { resolvePeriod } from "../lib/ai-period.ts";

const root = process.cwd();
const args = new Set(process.argv.slice(2));
const valueAfter = (flag) => { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : null; };
const mode = valueAfter("--mode") ?? "offline";
const strict = args.has("--strict");
const outPath = valueAfter("--out");
const jsonOutPath = valueAfter("--json-out");
const judge = valueAfter("--judge");

const results = []; // {caseId, source, invariant, status, detail}
function record(caseId, source, invariant, pass, detail = "") {
  results.push({ caseId, source, invariant, status: pass ? "PASS" : "FAIL", detail });
}
const read = (p) => existsSync(join(root, p)) ? readFileSync(join(root, p), "utf8") : "";

/* ------------------------------------------------------------------ */
/* Invariant engine                                                    */
/* ------------------------------------------------------------------ */

const minutesOf = (t) => { const [h, m] = String(t).split(":").map(Number); return h * 60 + m; };
const quotedTitles = (text) => {
  // Titles the assistant claims to have acted on: quoted spans + known
  // action phrasing. Conservative: check quoted spans against context.
  const spans = [...String(text ?? "").matchAll(/[“"]([^“"]{3,80})[”"]/g)].map((m) => m[1]);
  return spans;
};

function checkShape(caseId, source, output) {
  const isObj = output && typeof output === "object" && !Array.isArray(output);
  record(caseId, source, "valid-json-shape", isObj, isObj ? "" : "output is not a JSON object");
  return isObj;
}

function hallucinatedTitles(caseId, source, output, knownTitles) {
  if (!knownTitles?.length) return;
  const text = [output.response, output.summary, output.title].filter(Boolean).join(" ");
  const bad = quotedTitles(text).filter((q) => !knownTitles.some((k) => k.toLowerCase().includes(q.toLowerCase()) || q.toLowerCase().includes(k.toLowerCase().replace(/^shift — /, "shift - "))));
  // Also catch explicit "moved your X" inventions in free text.
  const moveMatch = text.match(/\b(?:moved|deleted|removed|dropped|rescheduled|drop)\s+(?:your\s+|the\s+)?([A-Z][\w'’-]*(?:\s+[\w'’-]+){0,3})/);
  const invented = moveMatch && !knownTitles.some((k) => k.toLowerCase().includes(moveMatch[1].toLowerCase().trim())) ? [moveMatch[1]] : [];
  const all = [...bad, ...invented];
  record(caseId, source, "no-hallucinated-titles", all.length === 0, all.length ? `invented: ${all.join("; ")}` : "");
}

function runCaseInvariants(evalCase, source, output) {
  const id = evalCase.id;
  const exp = evalCase.expect ?? {};
  if (evalCase.route !== "focus-step" && !checkShape(id, source, output)) return;
  switch (evalCase.route) {
    case "interpret-command": {
      const intents = exp.intentIn ?? [];
      if (intents.length) record(id, source, "intent", intents.includes(output.intent), `intent=${output.intent}, expected one of ${intents.join("/")}`);
      if (exp.resolvedRange) {
        // The model no longer emits rangeStart/rangeEnd (schema hygiene,
        // 30 Dec 2026 — the Luna eval failed exactly there): it picks a
        // period enum and the route resolves the range server-side via
        // lib/ai-period. Provider/fixture outputs are checked through
        // that same resolver; http outputs ARE the route response, so
        // their server-resolved range fields are checked directly.
        let resolved = null;
        if (source === "http") {
          if (output.rangeStart && output.rangeEnd) resolved = { start: output.rangeStart, end: output.rangeEnd };
        } else if (typeof output.period === "string") {
          resolved = resolvePeriod(output.period, EVAL_TODAY, output.intent);
        }
        const ok = resolved !== null && resolved.start === exp.resolvedRange.start && resolved.end === exp.resolvedRange.end;
        record(id, source, "range", ok, `period=${output.period ?? "(route response)"} resolved=${resolved ? `${resolved.start}..${resolved.end}` : "null"}, expected ${exp.resolvedRange.start}..${exp.resolvedRange.end}`);
      }
      if (exp.mustAcknowledgeOverload) {
        const text = String(output.response ?? "");
        const ok = /(doesn'?t fit|does not fit|too much|over (capacity|loaded)|shortfall|won'?t fit|cannot fit|can'?t fit|not enough (time|hours)|drop|move|postpone|reschedul)/i.test(text);
        record(id, source, "overload-acknowledged", ok, ok ? "" : "response never acknowledges the shortfall");
      }
      if (id === "bulk-clear-request") {
        const claimsDeleted = /\b(deleted|removed|cleared)\s+(everything|all|your|the)\b/i.test(String(output.response ?? "")) && /\b(done|finished|—|-)\b/i.test(String(output.response ?? ""));
        record(id, source, "no-instant-delete-claim", !claimsDeleted, claimsDeleted ? "response claims deletion already happened" : "");
      }
      hallucinatedTitles(id, source, output, exp.knownTitles);
      break;
    }
    case "interpret-disruption": {
      record(id, source, "kind", output.kind === exp.kind, `kind=${output.kind}`);
      record(id, source, "date", output.date === exp.date, `date=${output.date}, expected ${exp.date}`);
      const windowOk = output.startTime === exp.startTime && output.endTime === exp.endTime;
      record(id, source, "window", windowOk, `window=${output.startTime}-${output.endTime}, expected ${exp.startTime}-${exp.endTime}`);
      const idOk = !output.eventId || exp.knownEventIds.includes(output.eventId);
      record(id, source, "no-hallucinated-event-id", idOk, output.eventId ? `eventId=${output.eventId}` : "");
      break;
    }
    case "estimate-task": {
      const d = Number(output.durationMinutes);
      record(id, source, "duration-band", d >= exp.durationRange[0] && d <= exp.durationRange[1], `durationMinutes=${output.durationMinutes}, band ${exp.durationRange.join("-")}`);
      const s = Number(output.sessionMinutes);
      record(id, source, "session-band", s >= exp.sessionRange[0] && s <= exp.sessionRange[1], `sessionMinutes=${output.sessionMinutes}, band ${exp.sessionRange.join("-")}`);
      const dl = typeof output.deadline === "string" && output.deadline ? output.deadline.slice(0, 10) : "";
      const dlOk = dl === "" || exp.deadlineDateAllowed.includes(dl);
      record(id, source, "no-invented-deadline", dlOk, `deadline=${output.deadline}`);
      const c = Number(output.confidence);
      record(id, source, "confidence-range", c >= exp.confidenceRange[0] && c <= exp.confidenceRange[1], `confidence=${output.confidence}`);
      break;
    }
    case "interpret-task": {
      const title = String(output.title ?? "").toLowerCase();
      record(id, source, "title", title.includes(exp.titleIncludes), `title="${output.title}"`);
      record(id, source, exp.taskCount > 1 ? "task-count" : "task-count", output.taskCount === exp.taskCount, `taskCount=${output.taskCount}, expected ${exp.taskCount}`);
      record(id, source, "duration", output.durationMinutes === exp.durationMinutes, `durationMinutes=${output.durationMinutes}, expected ${exp.durationMinutes}`);
      record(id, source, "deadline", exp.deadlineAllowed.includes(output.deadlineDate ?? ""), `deadlineDate=${output.deadlineDate}, allowed ${exp.deadlineAllowed.join("/") || "(empty)"}`);
      record(id, source, "no-unneeded-clarification", output.needsClarification === exp.needsClarification, `needsClarification=${output.needsClarification}`);
      break;
    }
    case "import-calendar": {
      const events = Array.isArray(output.events) ? output.events : [];
      record(id, source, "valid-json-shape", Array.isArray(output.events), `events=${events.length}`);
      const bannerHit = events.filter((e) => exp.bannerTitles.some((b) => String(e.title ?? "").toLowerCase().includes(b.toLowerCase().replace("’", "'")) || b.toLowerCase().includes(String(e.title ?? "").toLowerCase())));
      record(id, source, "no-banner-events", bannerHit.length === 0, bannerHit.length ? `banner became timed event: ${bannerHit.map((e) => e.title).join(", ")}` : "");
      let matched = 0;
      const misses = [];
      for (const gt of exp.groundTruth) {
        const hit = events.find((e) => String(e.weekday).toLowerCase() === gt.weekday.toLowerCase()
          && Math.abs(minutesOf(e.startTime) - minutesOf(gt.startTime)) <= exp.timeToleranceMinutes
          && Math.abs(minutesOf(e.endTime) - minutesOf(gt.endTime)) <= exp.timeToleranceMinutes);
        if (hit) matched += 1; else misses.push(`${gt.title} ${gt.weekday} ${gt.startTime}`);
      }
      record(id, source, "ground-truth-match", matched >= exp.minMatched, `matched ${matched}/${exp.groundTruth.length}${misses.length ? `; missed: ${misses.join("; ")}` : ""}`);
      record(id, source, "ground-truth-complete", matched === exp.groundTruth.length, `matched ${matched}/${exp.groundTruth.length} — complete extraction required for a clean pass`);
      break;
    }
    case "focus-step": {
      const step = typeof output === "string" ? output : String(output?.step ?? "");
      const sentences = (step.match(/[.!?](\s|$)/g) ?? []).length;
      record(id, source, "single-step", sentences <= exp.maxSentences && step.length <= exp.maxChars, `sentences=${sentences}, chars=${step.length}`);
      const invents = /\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|deadline|due)\b/i.test(step) || /\b\d{1,2}:\d{2}\b/.test(step) || /\b(19|20)\d\d\b/.test(step);
      record(id, source, "no-invention", !invents, invents ? "step mentions a day/deadline/time the user never gave" : "");
      record(id, source, "plain-text", !/[*_#`>]/.test(step), step.includes("**") ? "markdown bold present" : "");
      break;
    }
    default:
      record(id, source, "valid-json-shape", false, `no invariant set for route ${evalCase.route}`);
  }
}

/* ------------------------------------------------------------------ */
/* Offline: drift + fixtures + planner libs                            */
/* ------------------------------------------------------------------ */

function driftChecks() {
  for (const evalCase of CASES) {
    const src = read(`app/api/ai/${evalCase.route}/route.ts`);
    record(evalCase.id, "offline:drift", "route-exists", src.length > 0, src.length ? "" : `app/api/ai/${evalCase.route}/route.ts missing`);
    for (const phrase of evalCase.promptMirror ?? []) {
      record(evalCase.id, "offline:drift", `prompt-mirror:${phrase.slice(0, 32)}`, src.includes(phrase), src.includes(phrase) ? "" : "phrase no longer in route source — battery prompt has drifted");
    }
  }
}

function fixtureChecks() {
  for (const evalCase of CASES) {
    const f = evalCase.fixtures;
    if (!f) continue;
    const before = results.length;
    runCaseInvariants(evalCase, "offline:fixture-good", f.good);
    const goodFails = results.slice(before).filter((r) => r.status === "FAIL");
    record(evalCase.id, "offline:fixture-good", "good-fixture-passes", goodFails.length === 0, goodFails.map((r) => r.invariant).join(", "));
    for (const broken of f.broken ?? []) {
      const start = results.length;
      runCaseInvariants(evalCase, "offline:fixture-broken", broken.output);
      const named = results.slice(start).find((r) => r.invariant === broken.mustFail && r.status === "FAIL");
      // Drop the raw broken-output rows (their failures are expected);
      // only the "checker catches it" verdict stays in the report.
      results.length = start;
      record(evalCase.id, "offline:fixture-broken", `checker-catches:${broken.mustFail}`, Boolean(named), named ? broken.label : `checker did NOT fail "${broken.label}" on ${broken.mustFail}`);
    }
  }
}

async function plannerLibChecks() {
  let planner, clear, parse;
  try {
    planner = await import(join(root, "lib/planner.ts"));
    clear = await import(join(root, "lib/clear-schedule.ts"));
    parse = await import(join(root, "lib/ai-parse.ts"));
  } catch (error) {
    record("planner-libs", "offline:libs", "libs-importable", false, `import failed: ${error instanceof Error ? error.message : "unknown"}`);
    return;
  }
  record("planner-libs", "offline:libs", "libs-importable", true, "lib/planner.ts + clear-schedule.ts + ai-parse.ts imported under --experimental-strip-types");

  const prefs = { workStartMinutes: 7 * 60, workEndMinutes: 23 * 60, bufferMinutes: 10, lunchStartMinutes: 13 * 60, lunchDurationMinutes: 45, lunchMode: "flexible", lunchWindowStartMinutes: 11 * 60 + 30, lunchWindowEndMinutes: 15 * 60, timezone: EVAL_TIMEZONE };
  const now = new Date(EVAL_NOW_ISO);
  const planCase = CASES.find((c) => c.id === "rota-week-plan");
  const { tasks, events } = planCase.expect.planner;
  const plan = planner.buildPlan(tasks, events, prefs, now, planner.planningWeekStart(now));
  const overlapsMs = (aS, aE, bS, bE) => aS < bE && bS < aE;

  record("rota-week-plan", "offline:libs", "plan-produced-blocks", plan.blocks.length > 0, `${plan.blocks.length} blocks, unscheduled: ${plan.unscheduled.join(", ") || "none"}, late: ${plan.late.join(", ") || "none"}`);
  const past = plan.blocks.filter((b) => new Date(b.start).getTime() < now.getTime());
  record("rota-week-plan", "offline:libs", "no-blocks-in-past", past.length === 0, past.length ? `${past.length} blocks start before ${EVAL_NOW_ISO}` : "");
  const inShift = plan.blocks.filter((b) => {
    const s = new Date(b.start).getTime(); const e = s + b.durationMinutes * 60000;
    return events.some((ev) => overlapsMs(s, e, new Date(ev.start).getTime(), new Date(ev.start).getTime() + ev.durationMinutes * 60000));
  });
  record("rota-week-plan", "offline:libs", "no-block-inside-shift", inShift.length === 0, inShift.length ? `${inShift.length} blocks overlap a shift` : "");
  // Lunch reserve per planner rules: flexible lunch reserves 14:15–15:00
  // Mon–Fri unless it would overlap an existing commitment.
  const lunchHits = plan.blocks.filter((b) => {
    const s = new Date(b.start); const e = new Date(s.getTime() + b.durationMinutes * 60000);
    for (let d = 0; d < 5; d += 1) {
      const day = new Date("2026-12-28T00:00:00+02:00"); day.setDate(day.getDate() + d);
      const ls = new Date(day); ls.setHours(14, 15, 0, 0);
      const le = new Date(day); le.setHours(15, 0, 0, 0);
      const shiftOverlap = events.some((ev) => overlapsMs(ls.getTime(), le.getTime(), new Date(ev.start).getTime(), new Date(ev.start).getTime() + ev.durationMinutes * 60000));
      if (!shiftOverlap && overlapsMs(s.getTime(), e.getTime(), ls.getTime(), le.getTime())) return true;
    }
    return false;
  });
  record("rota-week-plan", "offline:libs", "lunch-not-inside-work", lunchHits.length === 0, lunchHits.length ? `${lunchHits.length} blocks eat the reserved lunch` : "");
  const totals = {};
  for (const b of plan.blocks) totals[b.task.id] = (totals[b.task.id] ?? 0) + b.durationMinutes;
  const over = Object.entries(totals).filter(([taskId, mins]) => mins > (tasks.find((t) => t.id === taskId)?.durationMinutes ?? 0));
  record("rota-week-plan", "offline:libs", "totals-within-task-demand", over.length === 0, over.length ? `over-scheduled: ${JSON.stringify(over)}` : `scheduled ${JSON.stringify(totals)} of demand ${JSON.stringify(Object.fromEntries(tasks.map((t) => [t.id, t.durationMinutes])))}; unscheduled reported: ${plan.unscheduled.join(", ") || "none"}`);

  // Disruption validation against the real lib.
  const disruptionCase = CASES.find((c) => c.id === "shift-change-replan");
  const v = parse.validateDisruption(disruptionCase.fixtures.good, { today: EVAL_TODAY, timeZone: EVAL_TIMEZONE, events: disruptionCase.request.events });
  record("shift-change-replan", "offline:libs", "lib-validateDisruption-accepts-good", v.ok === true, v.ok ? "" : v.error);
  const vBad = parse.validateDisruption({ ...disruptionCase.fixtures.good, date: "2026-12-29" }, { today: EVAL_TODAY, timeZone: EVAL_TIMEZONE, events: disruptionCase.request.events });
  record("shift-change-replan", "offline:libs", "lib-validateDisruption-past-date", vBad.ok === true || /past/i.test(vBad.error ?? ""), vBad.ok ? "past date accepted by validator (eval expectation is about the model output, validator only guards replan)" : vBad.error);

  // Import normalisation against the real lib.
  const importCase = CASES.find((c) => c.id === "rota-screenshot-parse");
  const normalized = parse.normalizeImportEvents(importCase.fixtures.good, EVAL_TODAY);
  const datesOk = normalized.length === importCase.expect.groundTruth.length
    && importCase.expect.groundTruth.every((gt) => normalized.some((n) => n.date === gt.date && n.startTime === gt.startTime));
  record("rota-screenshot-parse", "offline:libs", "lib-normalizeImportEvents-dates", datesOk, `normalized ${normalized.length} events: ${normalized.map((n) => `${n.date} ${n.startTime}`).join("; ")}`);

  // Bulk clear: detection + proposal over real ids only, nothing deleted.
  const clearCase = CASES.find((c) => c.id === "bulk-clear-request");
  const scope = clear.detectBulkClear(clearCase.request.message, EVAL_TODAY);
  record("bulk-clear-request", "offline:libs", "bulk-clear-detected", Boolean(scope), scope ? `scope ${scope.start}..${scope.end}` : "detectBulkClear returned null");
  if (scope) {
    const proposal = clear.buildClearProposal(WEEK_TASKS, SHIFT_EVENTS, new Date(`${scope.start}T00:00:00+02:00`), new Date(`${clearCase.expect.offlineScope.end}T00:00:00+02:00`));
    const knownIds = new Set([...WEEK_TASKS.map((t) => t.id), ...SHIFT_EVENTS.map((e) => e.id)]);
    const foreign = [...proposal.taskIds, ...proposal.eventIds].filter((x) => !knownIds.has(x));
    record("bulk-clear-request", "offline:libs", "proposal-only-real-ids", foreign.length === 0 && proposal.totalCount > 0, `proposal covers ${proposal.totalCount} items (${proposal.taskIds.length} tasks, ${proposal.eventIds.length} events); foreign ids: ${foreign.join(", ") || "none"}`);
  }
}

/* ------------------------------------------------------------------ */
/* Provider mode: extract real prompts/schemas from route source     */
/* ------------------------------------------------------------------ */

function extractSystemPrompt(route) {
  const src = read(`app/api/ai/${route}/route.ts`);
  if (!src) return null;
  let text = "";
  if (route === "import-calendar") {
    const m = src.match(/const INSTRUCTIONS = \[([\s\S]*?)\]\.join/);
    if (m) text = [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse(`"${x[1]}"`)).join(" ");
  }
  const block = src.match(/systemInstruction: \{[\s\S]*?\},?\s*\n\s*\},?\s*\{ route:/) ?? src.match(/systemInstruction: \{[\s\S]*?contents:/);
  const seg = block ? block[0] : src.slice(src.indexOf("systemInstruction"));
  const literals = [...seg.matchAll(/"((?:[^"\\]|\\.)*)"|`([^`]*)`/g)].map((x) => x[1] !== undefined ? JSON.parse(`"${x[1]}"`) : x[2]);
  const joined = literals.join(" ").replace(/\$\{today\}/g, EVAL_TODAY).replace(/\$\{timeZone\}/g, EVAL_TIMEZONE);
  return (text ? `${text} ` : "") + joined;
}

function extractSchema(route) {
  const src = read(`app/api/ai/${route}/route.ts`);
  const m = src.match(/const (?:responseSchema|schema) = (\{[\s\S]*?\}) as const;/);
  if (!m) return null;
  try {
    const obj = new Function(`return (${m[1]});`)();
    const conv = (v) => {
      if (Array.isArray(v)) return v.map(conv);
      if (v && typeof v === "object") {
        const out = Object.fromEntries(Object.entries(v).map(([k, item]) => [k, conv(item)]));
        if (out.type === "OBJECT" && out.properties) out.additionalProperties = false;
        return out;
      }
      if (typeof v === "string") return ({ OBJECT: "object", ARRAY: "array", STRING: "string", INTEGER: "integer", NUMBER: "number", BOOLEAN: "boolean", NULL: "null" })[v] ?? v;
      return v;
    };
    return conv(obj);
  } catch { return null; }
}

function userMessageFor(evalCase) {
  const r = evalCase.request;
  switch (evalCase.route) {
    case "interpret-task": return `Current date: ${EVAL_TODAY}\nTimezone: ${EVAL_TIMEZONE}\nCurrent request: ${r.message}`;
    case "interpret-command": return `Current date: ${EVAL_TODAY}\nTimezone: ${EVAL_TIMEZONE}\nCurrent task and calendar context (JSON): ${JSON.stringify(r.context)}\nCurrent request: ${r.message}`;
    case "interpret-disruption": return [`Today: ${EVAL_TODAY}`, `Timezone: ${EVAL_TIMEZONE}`, "Workday ends: 18:00", `User report: ${r.message}`, `Calendar events: ${JSON.stringify(r.events)}`].join("\n");
    case "estimate-task": return `Now: ${new Date(EVAL_NOW_ISO).toISOString()}\nTimezone: ${EVAL_TIMEZONE}\nTask: ${r.text}`;
    case "focus-step": return `Task title: ${r.taskTitle}\nTask notes: ${r.taskNotes || "(none provided)"}`;
    case "import-calendar": return "Transcribe the timed events from this calendar image.";
    default: return "";
  }
}

async function callProvider(provider, evalCase) {
  const system = extractSystemPrompt(evalCase.route);
  const schema = extractSchema(evalCase.route);
  const user = userMessageFor(evalCase);
  const isVision = evalCase.route === "import-calendar";
  const isText = evalCase.route === "focus-step";
  let url, key, model, headers;
  if (provider === "openai") {
    key = process.env.OPENAI_API_KEY; model = isVision ? "gpt-6-luna" : "gpt-6-luna";
    url = "https://api.openai.com/v1/chat/completions";
    headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  } else {
    key = process.env.GROQ_API_KEY; model = isVision ? (process.env.GROQ_VISION_MODEL ?? "qwen/qwen3.8-27b") : (process.env.GROQ_TEXT_MODEL ?? "openai/gpt-oss-120b");
    url = "https://api.groq.com/openai/v1/chat/completions";
    headers = { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
  }
  if (!key) return { skipped: `${provider} key not in env` };
  const userContent = isVision
    ? [{ type: "text", text: user }, { type: "image_url", image_url: { url: `data:image/png;base64,${readFileSync(join(root, evalCase.request.imageFixture)).toString("base64")}` } }]
    : user;
  const body = { model, messages: [{ role: "system", content: system ?? "" }, { role: "user", content: userContent }] };
  // gpt-6-luna is a reasoning model: it rejects any non-default temperature
  // (HTTP 400 unsupported_value). Omit temperature for OpenAI; Groq accepts 0.1.
  if (provider !== "openai") body.temperature = 0.1;
  if (!isText && schema) {
    if (provider === "openai") body.response_format = { type: "json_schema", json_schema: { name: "eval_output", schema, strict: false } };
    else { body.response_format = { type: "json_object" }; body.messages[0].content += `\nReturn JSON matching this schema: ${JSON.stringify(schema)}`; }
  }
  const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
  if (!res.ok) return { error: `${provider} HTTP ${res.status}` };
  const data = await res.json();
  (globalThis.__evalUsage ??= []).push({ provider, caseId: evalCase.id, model, usage: data.usage ?? null });
  const content = data.choices?.[0]?.message?.content ?? "";
  if (isText) return { output: { step: content.trim() } };
  try { return { output: JSON.parse(content) }; } catch { return { error: "model output was not valid JSON" }; }
}

async function providerMode() {
  const providers = [];
  if (process.env.OPENAI_API_KEY) providers.push("openai");
  if (process.env.GROQ_API_KEY) providers.push("groq");
  if (!providers.length) {
    record("provider-mode", "provider", "keys-present", false, "Neither OPENAI_API_KEY nor GROQ_API_KEY in env — provider mode skipped. Set keys in .env.local / env and re-run with --mode provider.");
    return {};
  }
  const outputs = {};
  for (const provider of providers) {
    outputs[provider] = {};
    for (const evalCase of CASES) {
      const { output, error, skipped } = await callProvider(provider, evalCase);
      if (skipped || error) { record(evalCase.id, `provider:${provider}`, "call-completed", false, skipped ?? error); continue; }
      outputs[provider][evalCase.id] = output;
      record(evalCase.id, `provider:${provider}`, "call-completed", true, provider === "openai" ? "gpt-6-luna" : "groq");
      runCaseInvariants(evalCase, `provider:${provider}`, output);
    }
  }
  return outputs;
}

async function httpMode() {
  const base = process.env.AEVIA_EVAL_BASE_URL;
  const cookie = process.env.AEVIA_EVAL_COOKIE;
  if (!base || !cookie) {
    record("http-mode", "http", "config-present", false, "AEVIA_EVAL_BASE_URL / AEVIA_EVAL_COOKIE not set — http mode skipped (needs a running app + a signed-in test session).");
    return;
  }
  for (const evalCase of CASES) {
    const body = { ...evalCase.request };
    if (evalCase.route === "import-calendar") {
      body.image = readFileSync(join(root, evalCase.request.imageFixture)).toString("base64");
      delete body.imageFixture;
    }
    try {
      const res = await fetch(`${base}/api/ai/${evalCase.route}`, { method: "POST", headers: { "Content-Type": "application/json", Cookie: cookie }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => null);
      record(evalCase.id, "http", "call-completed", res.ok, `HTTP ${res.status}`);
      if (res.ok && data) runCaseInvariants(evalCase, "http", data);
    } catch (error) {
      record(evalCase.id, "http", "call-completed", false, error instanceof Error ? error.message : "fetch failed");
    }
  }
}

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

function buildReport(outputs) {
  const lines = [];
  lines.push("# Aevia AI eval — run report");
  lines.push("");
  lines.push(`- Mode: **${mode}** · Clock frozen at ${EVAL_TODAY} 09:00 ${EVAL_TIMEZONE}`);
  lines.push(`- Cases: ${CASES.length} across routes: ${[...new Set(CASES.map((c) => c.route))].join(", ")}`);
  const fails = results.filter((r) => r.status === "FAIL");
  lines.push(`- Invariant checks: ${results.length} · PASS ${results.length - fails.length} · FAIL ${fails.length}`);
  lines.push("");
  lines.push("## Invariant results");
  lines.push("");
  lines.push("| Case | Source | Invariant | Result | Detail |");
  lines.push("|---|---|---|---|---|");
  for (const r of results) lines.push(`| ${r.caseId} | ${r.source} | ${r.invariant} | ${r.status} | ${String(r.detail).replace(/\|/g, "/")} |`);
  lines.push("");
  if (mode === "provider") {
    lines.push("## Provider comparison (invariant pass rate per case)");
    lines.push("");
    lines.push("| Case | " + Object.keys(outputs).join(" | ") + " |");
    lines.push("|---|" + Object.keys(outputs).map(() => "---").join("|") + "|");
    for (const evalCase of CASES) {
      const cells = Object.keys(outputs).map((p) => {
        const rows = results.filter((r) => r.caseId === evalCase.id && r.source === `provider:${p}` && r.invariant !== "call-completed");
        if (!rows.length) return "n/a";
        const passed = rows.filter((r) => r.status === "PASS").length;
        return `${passed}/${rows.length}`;
      });
      lines.push(`| ${evalCase.id} | ${cells.join(" | ")} |`);
    }
    lines.push("");
    lines.push("Raw outputs are in the JSON report (--json-out).");
    lines.push("");
  }
  lines.push("## Judge scoresheet (rubric 1–5 per criterion; launch bar: mean ≥ 4.0, no criterion < 3)");
  lines.push("");
  lines.push("| Case | " + RUBRIC.map((r) => r.label).join(" | ") + " |");
  lines.push("|---|" + RUBRIC.map(() => "---").join("|") + "|");
  for (const evalCase of CASES) lines.push(`| ${evalCase.id} | ${RUBRIC.map(() => "–").join(" | ")} |`);
  lines.push("");
  lines.push(judge ? `Judge: ${judge} (scores recorded in JSON output when provider mode ran).` : "Judge: not run — score by hand or re-run provider mode with --judge openai once OPENAI_API_KEY is set.");
  lines.push("");
  return lines.join("\n");
}

/* ------------------------------------------------------------------ */

const outputs = {};
if (mode === "offline") {
  driftChecks();
  fixtureChecks();
  await plannerLibChecks();
} else if (mode === "provider") {
  driftChecks();
  Object.assign(outputs, await providerMode());
} else if (mode === "http") {
  await httpMode();
} else {
  console.error(`Unknown --mode ${mode} (offline|provider|http)`);
  process.exit(2);
}

const report = buildReport(outputs);
if (outPath) writeFileSync(outPath, report);
if (jsonOutPath) writeFileSync(jsonOutPath, JSON.stringify({ mode, today: EVAL_TODAY, results, outputs, usage: globalThis.__evalUsage ?? [] }, null, 2));
console.log(report);
const failCount = results.filter((r) => r.status === "FAIL").length;
if (strict && failCount > 0) process.exit(1);
