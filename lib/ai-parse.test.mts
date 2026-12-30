import assert from "node:assert/strict";
import test from "node:test";
import {
  capEstimate,
  commandOutputUseless,
  isEventKind,
  isUsableEstimateOutput,
  lowConfidenceFields,
  normalizeImportEvents,
  normalizeImportExcluded,
  resolveImportDate,
  resolveToday,
  sanitizeEstimateDeadline,
  taskOutputError,
  validateDisruption,
} from "./ai-parse.ts";
import { trustedClientIp, verifyTurnstileToken } from "./ai-request.ts";

// Inventory 10/11 regressions (30 Dec 2026). Today fixture: Wed 2026-12-30.
const TODAY = "2026-12-30";

test("import: past Mon 28 stays past+flagged, never rolls +6 months", () => {
  const resolved = resolveImportDate({ weekday: "monday", dayOfMonth: 28 }, TODAY);
  assert.deepEqual(resolved, { date: "2026-12-28", past: true });
  const events = normalizeImportEvents(
    { events: [{ title: "Standup", weekday: "monday", dayOfMonth: 28, startTime: "09:00", endTime: "09:30", confidence: 0.9 }] },
    TODAY,
  );
  assert.equal(events[0].date, "2026-12-28");
  assert.equal(events[0].needsReview, true);
});

test("import: future date in window resolves; implausible explicit date dropped", () => {
  assert.deepEqual(
    resolveImportDate({ weekday: "friday", dayOfMonth: 1, month: 1 }, TODAY),
    { date: "2027-01-01", past: false },
  );
  assert.equal(resolveImportDate({ date: "2027-06-28" }, TODAY), null);
  assert.equal(resolveImportDate({ date: "2026-02-30" }, TODAY), null);
  assert.equal(resolveImportDate({ weekday: "monday", dayOfMonth: 28, month: 6, year: 2027 }, TODAY), null);
});

test("import: end==start is review-flagged 0m, not a 24h event; kind enum enforced", () => {
  const events = normalizeImportEvents(
    { events: [
      { title: "Block", weekday: "thursday", dayOfMonth: 31, startTime: "09:00", endTime: "09:00", confidence: 0.9, kind: "personal" },
      { title: "Focus time", weekday: "thursday", dayOfMonth: 31, startTime: "10:00", endTime: "11:00", confidence: 0.9, kind: "focus" },
    ] },
    TODAY,
  );
  assert.equal(events[0].durationMinutes, 0);
  assert.equal(events[0].needsReview, true);
  assert.equal(events[0].kind, "meeting"); // invalid kind coerced via allowlist
  assert.equal(events[1].kind, "focus");
  assert.equal(isEventKind("personal"), false);
  assert.deepEqual(normalizeImportEvents({ events: [] }, TODAY), []);
});

test("disruption: >1440m overrun and past date rejected with UI-safe errors", () => {
  const events = [{ id: "e1", start: "2026-12-30T09:00:00.000Z", durationMinutes: 60 }];
  const base = { kind: "meeting_overrun", eventId: "e1", summary: "Ran late", clarification: "" };
  const poison = validateDisruption({ ...base, date: "2027-01-05", newEndTime: "10:00" }, { today: TODAY, timeZone: "UTC", events });
  assert.equal(poison.ok, false);
  if (!poison.ok) assert.match(poison.error, /24 hours|next month/);
  const sameDayPoison = validateDisruption(
    { ...base, date: "2026-12-31", newEndTime: "10:00" },
    { today: TODAY, timeZone: "UTC", events },
  );
  assert.equal(sameDayPoison.ok, false);
  if (!sameDayPoison.ok) assert.match(sameDayPoison.error, /24 hours/);
  const past = validateDisruption(
    { kind: "unavailable_window", date: "2026-12-28", startTime: "13:00", endTime: "17:00", summary: "Out", clarification: "" },
    { today: TODAY, timeZone: "UTC", events },
  );
  assert.equal(past.ok, false);
  if (!past.ok) assert.match(past.error, /past/);
  const ok = validateDisruption({ ...base, date: TODAY, newEndTime: "11:30" }, { today: TODAY, timeZone: "UTC", events });
  assert.equal(ok.ok, true);
});

test("disruption: empty clarification is useless output, not a dead end", () => {
  const result = validateDisruption(
    { kind: "clarification", summary: "", clarification: "  " },
    { today: TODAY, timeZone: "UTC", events: [] },
  );
  assert.equal(result.ok, false);
});

test("estimate: {} is useless, cap aligns to 480, deadline sanity", () => {
  assert.equal(isUsableEstimateOutput({}), false);
  assert.equal(isUsableEstimateOutput({ title: "Essay", durationMinutes: 2400 }), true);
  const capped = capEstimate({
    title: "Essay", durationMinutes: 2400, sessionMinutes: 90, sessions: 27,
    confidence: 0.5, rationale: "x", source: "ai" as const,
  });
  assert.equal(capped.durationMinutes, 480);
  assert.ok(capped.sessionMinutes <= capped.durationMinutes);
  const now = new Date("2026-12-30T10:00:00Z");
  assert.equal(sanitizeEstimateDeadline("2026-12-29T17:00:00Z", now), undefined); // past
  assert.equal(sanitizeEstimateDeadline("9999-01-01T00:00:00Z", now), undefined); // year 9999
  assert.equal(sanitizeEstimateDeadline("2027-02-30T17:00:00Z", now), undefined); // Feb 30
  assert.equal(sanitizeEstimateDeadline("2027-01-15T17:00:00Z", now), "2027-01-15T17:00:00.000Z");
});

test("task/command useless-output and past-deadline checks", () => {
  assert.match(taskOutputError({ needsClarification: false, deadlineDate: "2026-12-01" }, TODAY) ?? "", /past/);
  assert.match(taskOutputError({ needsClarification: true, clarification: "" }, TODAY) ?? "", /couldn't work out/);
  assert.equal(taskOutputError({ needsClarification: false, deadlineDate: "2027-01-10" }, TODAY), null);
  assert.equal(commandOutputUseless({ intent: "chat", response: "", clarification: "" }), true);
  assert.equal(commandOutputUseless({ intent: "chat", response: "Hello", clarification: "" }), false);
  assert.equal(commandOutputUseless({ intent: "create_task", response: "", clarification: "" }), false);
});

test("resolveToday distrusts forged client dates", () => {
  const now = new Date("2026-12-30T10:00:00Z");
  assert.equal(resolveToday("9999-01-01", now), TODAY);
  assert.equal(resolveToday("2026-02-30", now), TODAY);
  assert.equal(resolveToday("2026-12-31", now), "2026-12-31"); // tz skew allowed
});

test("trusted IP prefers platform headers over spoofable first XFF", () => {
  const headers = (map: Record<string, string>) => ({ get: (name: string) => map[name] ?? null });
  assert.equal(trustedClientIp(headers({ "x-real-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9, 1.2.3.4" })), "1.2.3.4");
  assert.equal(trustedClientIp(headers({ "x-forwarded-for": "9.9.9.9, 5.6.7.8" })), "5.6.7.8");
  assert.equal(trustedClientIp(headers({})), "unknown");
});

test("turnstile hook: unconfigured passes, configured fails closed", async () => {
  delete process.env.TURNSTILE_SECRET_KEY;
  assert.equal(await verifyTurnstileToken(undefined, "1.2.3.4"), true);
  process.env.TURNSTILE_SECRET_KEY = "test-secret";
  try {
    assert.equal(await verifyTurnstileToken(undefined, "1.2.3.4"), false);
    const okFetch = async () => new Response(JSON.stringify({ success: true }), { status: 200 });
    assert.equal(await verifyTurnstileToken("tok", "1.2.3.4", okFetch as typeof fetch), true);
    const downFetch = async () => { throw new Error("down"); };
    assert.equal(await verifyTurnstileToken("tok", "1.2.3.4", downFetch as typeof fetch), false);
  } finally {
    delete process.env.TURNSTILE_SECRET_KEY;
  }
});

test("import: per-field confidence passes through clamped; falls back to overall", () => {
  const events = normalizeImportEvents(
    { events: [
      { title: "Shift", weekday: "thursday", dayOfMonth: 31, startTime: "09:00", endTime: "10:00", confidence: 0.9,
        fieldConfidence: { title: 1.4, date: 0.9, start: -0.2, duration: 0.8 } },
      { title: "Gym", weekday: "thursday", dayOfMonth: 31, startTime: "18:00", endTime: "19:00", confidence: 0.9 },
    ] },
    TODAY,
  );
  assert.deepEqual(events[0].fieldConfidence, { title: 1, date: 0.9, start: 0, duration: 0.8 });
  assert.deepEqual(events[1].fieldConfidence, { title: 0.9, date: 0.9, start: 0.9, duration: 0.9 });
});

test("import: derived fields are downgraded — missing start, zero duration, past date", () => {
  const events = normalizeImportEvents(
    { events: [
      { title: "Mystery", weekday: "thursday", dayOfMonth: 31, startTime: "soon", endTime: "", confidence: 0.95 },
      { title: "Old", weekday: "monday", dayOfMonth: 28, startTime: "09:00", endTime: "10:00", confidence: 0.95 },
    ] },
    TODAY,
  );
  assert.equal(events[0].fieldConfidence.start, 0);
  assert.equal(events[0].fieldConfidence.duration, 0);
  assert.ok(events[1].fieldConfidence.date <= 0.5, "past date must not carry high date confidence");
});

test("import: one low field flags review and names the field, even at high overall confidence", () => {
  const events = normalizeImportEvents(
    { events: [{ title: "Shift", weekday: "thursday", dayOfMonth: 31, startTime: "09:00", endTime: "10:00", confidence: 0.95,
      fieldConfidence: { title: 0.95, date: 0.95, start: 0.3, duration: 0.95 } }] },
    TODAY,
  );
  assert.equal(events[0].needsReview, true);
  assert.deepEqual(lowConfidenceFields(events[0]), ["start"]);
});

test("import: reader note is trimmed, collapsed and capped; non-string becomes empty", () => {
  const events = normalizeImportEvents(
    { events: [
      { title: "A", weekday: "thursday", dayOfMonth: 31, startTime: "09:00", endTime: "10:00", confidence: 0.9, note: "  title  cut off\n at edge " },
      { title: "B", weekday: "thursday", dayOfMonth: 31, startTime: "11:00", endTime: "12:00", confidence: 0.9, note: "x".repeat(300) },
      { title: "C", weekday: "thursday", dayOfMonth: 31, startTime: "13:00", endTime: "14:00", confidence: 0.9, note: 42 },
    ] },
    TODAY,
  );
  assert.equal(events[0].note, "title cut off at edge");
  assert.equal(events[1].note.length, 200);
  assert.equal(events[2].note, "");
});

test("import excluded: banners listed with reasons; junk dropped, dupes merged, capped", () => {
  const excluded = normalizeImportExcluded({ excluded: [
    { title: "New Year's Day", reason: "All-day banner — no timed block" },
    { title: "  Team   lunch week ", reason: "Multi-day bar" },
    { title: "new year's day", reason: "all-day banner — no timed block" },
    { title: "", reason: "no title" },
    { reason: "title missing" },
    "not an object",
    { title: "Payday" },
  ] });
  assert.deepEqual(excluded, [
    { title: "New Year's Day", reason: "All-day banner — no timed block" },
    { title: "Team lunch week", reason: "Multi-day bar" },
    { title: "Payday", reason: "Not a timed event" },
  ]);
  assert.deepEqual(normalizeImportExcluded({}), []);
  assert.deepEqual(normalizeImportExcluded({ excluded: "nope" }), []);
  assert.deepEqual(normalizeImportExcluded(null), []);
  const many = normalizeImportExcluded({ excluded: Array.from({ length: 30 }, (_, i) => ({ title: `Item ${i}`, reason: "r" })) });
  assert.equal(many.length, 20);
});
