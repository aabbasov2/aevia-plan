#!/usr/bin/env node
/**
 * Syllabus import eval (Stage 5, plan §7).
 *
 * offline (default): scores the deterministic pipeline
 *   (normalizeSyllabus + resolveSyllabusDates) against representative
 *   model outputs in the fixture corpus. This measures OUR code —
 *   anchoring, validation, flag precision — not the model.
 * provider (--provider): sends each fixture's documentText to Luna
 *   (gpt-6-luna) with the import-syllabus route's own INSTRUCTIONS,
 *   then scores the live output through the same pipeline. Measures
 *   the real extraction on SYNTHETIC documents — honest, but not a
 *   substitute for real university PDFs. Needs OPENAI_API_KEY in the
 *   environment or the repo .env.local. Small spend (4 short calls).
 *
 * Metrics per case: deadline/exam date accuracy after anchoring
 * (target ≥95%), needsReview flag recall on the hand-labelled
 * uncertain items (target 100%), session/week counts.
 *
 * Run: node --experimental-strip-types scripts/syllabus-eval.mjs [--provider]
 */
import { existsSync, readFileSync } from "node:fs";
import { CASES } from "./syllabus-eval-fixtures.mjs";
import { normalizeSyllabus, resolveSyllabusDates } from "../lib/ai-parse.ts";

const providerMode = process.argv.includes("--provider");

function scoreCase(testCase, modelOutput) {
  const courses = normalizeSyllabus(modelOutput);
  const truth = testCase.groundTruth;
  const result = { id: testCase.id, courses: courses.length, datedTotal: 0, datedCorrect: 0, misses: [], flagTotal: testCase.uncertainTitles.length, flagHits: 0, flagMisses: [], sessions: 0, weeks: 0 };
  const allDated = [];
  for (const course of courses) {
    const resolved = resolveSyllabusDates(course, testCase.anchor);
    result.sessions += resolved.sessions.length;
    result.weeks += resolved.weeks.length;
    for (const item of [...resolved.deadlines, ...resolved.exams]) {
      allDated.push(item);
      const expected = truth.deadlines[item.title] ?? truth.exams[item.title];
      if (expected) {
        result.datedTotal += 1;
        if (item.resolvedDate === expected) result.datedCorrect += 1;
        else result.misses.push(`${item.title}: got ${item.resolvedDate}, want ${expected}`);
      }
    }
  }
  for (const title of testCase.uncertainTitles) {
    const item = allDated.find((entry) => entry.title === title);
    if (item?.needsReview) result.flagHits += 1;
    else result.flagMisses.push(title);
  }
  if (truth.courses !== undefined && courses.length !== truth.courses) {
    result.misses.push(`courses: got ${courses.length}, want ${truth.courses}`);
  }
  if (truth.sessions !== undefined && result.sessions !== truth.sessions) {
    result.misses.push(`sessions: got ${result.sessions}, want ${truth.sessions}`);
  }
  if (truth.weeks !== undefined && result.weeks !== truth.weeks) {
    result.misses.push(`weeks: got ${result.weeks}, want ${truth.weeks}`);
  }
  return result;
}

async function providerOutput(testCase, instructions, apiKey) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: "gpt-6-luna",
      store: false,
      reasoning_effort: "none",
      max_completion_tokens: 16384,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `${instructions}\nUser's current local date: 2027-01-15.` },
        { role: "user", content: `Extract the course syllabus from this document text:\n\n${testCase.documentText}` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`provider ${response.status}`);
  const body = await response.json();
  const text = body.choices?.[0]?.message?.content;
  return JSON.parse(text);
}

function routeInstructions() {
  const source = readFileSync(new URL("../app/api/ai/import-syllabus/route.ts", import.meta.url), "utf8");
  const parts = [...source.matchAll(/"([^"\\]*(?:\\.[^"\\]*)*)"/g)]
    .map((match) => match[1])
    .filter((line) => line.startsWith("Act as") || line.startsWith("Each course") || line.startsWith("sessions:") || line.startsWith("weeks:") || line.startsWith("deadlines:") || line.startsWith("exams:") || line.startsWith("Do NOT") || line.startsWith("The document may") || line.startsWith("excluded:") || line.startsWith("If the document contains"));
  return parts.join(" ");
}

async function main() {
  let apiKey = process.env.OPENAI_API_KEY;
  if (providerMode && !apiKey && existsSync(".env.local")) {
    const match = readFileSync(".env.local", "utf8").match(/^OPENAI_API_KEY=(.+)$/m);
    if (match) apiKey = match[1].trim();
  }
  if (providerMode && !apiKey) {
    console.error("provider mode needs OPENAI_API_KEY");
    process.exit(2);
  }
  const instructions = providerMode ? routeInstructions() : "";
  const results = [];
  for (const testCase of CASES) {
    const output = providerMode ? await providerOutput(testCase, instructions, apiKey) : testCase.modelOutput;
    results.push(scoreCase(testCase, output));
  }
  const totals = results.reduce((acc, r) => ({
    datedTotal: acc.datedTotal + r.datedTotal,
    datedCorrect: acc.datedCorrect + r.datedCorrect,
    flagTotal: acc.flagTotal + r.flagTotal,
    flagHits: acc.flagHits + r.flagHits,
  }), { datedTotal: 0, datedCorrect: 0, flagTotal: 0, flagHits: 0 });
  console.log(JSON.stringify({ mode: providerMode ? "provider" : "offline", results, totals }, null, 2));
}

await main();
