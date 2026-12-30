import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  AiIntentKeys, DUPLICATE_RESPONSE_HEADER, isDuplicateResponse, shouldCompleteIntent,
} from "./ai-idempotency.ts";

// Inventory 26: stable key per user action, not unique per click.
test("double-click and failed retry reuse the same key", () => {
  const keys = new AiIntentKeys();
  const body = JSON.stringify({ message: "plan my essay" });
  const first = keys.keyFor("/api/ai/interpret-task", body);
  assert.equal(keys.keyFor("/api/ai/interpret-task", body), first);
  keys.markOutcome("/api/ai/interpret-task", body, 502);
  assert.equal(keys.keyFor("/api/ai/interpret-task", body), first);
  // 409 (original running/charged) also keeps the key: a retry must
  // never mint a fresh key that could double-charge.
  keys.markOutcome("/api/ai/interpret-task", body, 409);
  assert.equal(keys.keyFor("/api/ai/interpret-task", body), first);
});

test("success completes the action; identical repeat is a new action", () => {
  const keys = new AiIntentKeys();
  const body = JSON.stringify({ text: "finish essay" });
  const first = keys.keyFor("/api/ai/estimate-task", body);
  keys.markOutcome("/api/ai/estimate-task", body, 200);
  const second = keys.keyFor("/api/ai/estimate-task", body);
  assert.notEqual(second, first);
});

// Client/server contract (QA P1 #8, wave-3): the server answers a
// duplicate/in-flight request with 409 + fallback body + duplicate
// flag/header, and the client must not mark the intent completed for
// it — otherwise the next click mints a fresh key and can charge again
// while the original is still running.
test("contract: only a plain 2xx completes an intent", () => {
  assert.equal(shouldCompleteIntent(200), true);
  assert.equal(shouldCompleteIntent(201), true);
  assert.equal(shouldCompleteIntent(409), false);
  assert.equal(shouldCompleteIntent(429), false);
  assert.equal(shouldCompleteIntent(500), false);
  // A duplicate flag outranks even a 2xx status.
  assert.equal(shouldCompleteIntent(200, true), false);
});

test("contract: duplicate-flagged 200 keeps the same key for the next click", () => {
  const keys = new AiIntentKeys();
  const body = JSON.stringify({ text: "finish essay" });
  const first = keys.keyFor("/api/ai/estimate-task", body);
  keys.markOutcome("/api/ai/estimate-task", body, 200, true);
  assert.equal(keys.keyFor("/api/ai/estimate-task", body), first);
});

test("contract: duplicate detection reads status and header", () => {
  const headers = (value: string | null) => ({
    get: (name: string) => (name === DUPLICATE_RESPONSE_HEADER ? value : null),
  });
  assert.equal(isDuplicateResponse({ status: 409, headers: headers(null) }), true);
  assert.equal(isDuplicateResponse({ status: 200, headers: headers("true") }), true);
  assert.equal(isDuplicateResponse({ status: 200, headers: headers(null) }), false);
});

test("contract: estimate route answers duplicates with 409 + flag + header, never plain 200", () => {
  const route = readFileSync(new URL("../app/api/ai/estimate-task/route.ts", import.meta.url), "utf8");
  assert.match(route, /status: 409/);
  assert.match(route, /duplicate: true/);
  assert.match(route, /\[DUPLICATE_RESPONSE_HEADER\]: "true"/);
  assert.match(route, /reserveAnonAiAttempt/);
});

test("different payload or route is a different action", () => {
  const keys = new AiIntentKeys();
  const a = keys.keyFor("/api/ai/interpret-task", JSON.stringify({ message: "a" }));
  const b = keys.keyFor("/api/ai/interpret-task", JSON.stringify({ message: "b" }));
  const c = keys.keyFor("/api/ai/interpret-command", JSON.stringify({ message: "a" }));
  assert.notEqual(a, b);
  assert.notEqual(a, c);
});
