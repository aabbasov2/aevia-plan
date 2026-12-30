import assert from "node:assert/strict"; import test from "node:test";
import { deterministicEstimate, sanitizeEstimate } from "./task-estimate.ts";
const monday = new Date(2027, 0, 4, 8, 0);
test("essay by Friday 5pm: 5h estimate, Friday 17:00 deadline, low confidence", () => {
  const e = deterministicEstimate("finish essay by 5pm friday", monday);
  assert.equal(e.durationMinutes, 300); assert.equal(e.sessions, 5);
  const d = new Date(e.deadline!); assert.equal(d.getDay(), 5); assert.equal(d.getHours(), 17);
  assert.ok(e.confidence < 0.5); assert.equal(e.source, "fallback");
});
test("explicit duration wins with high confidence; AI output is clamped", () => {
  const e = deterministicEstimate("write report, 2 hours, by tomorrow", monday);
  assert.equal(e.durationMinutes, 120); assert.equal(e.confidence, 0.9);
  const ai = sanitizeEstimate({ durationMinutes: 99999, sessionMinutes: 500, confidence: 4, deadline: "junk" }, e);
  assert.equal(ai.durationMinutes, 2400); assert.equal(ai.sessionMinutes, 90); assert.equal(ai.confidence, 0.95);
  assert.equal(ai.deadline, e.deadline); assert.equal(ai.source, "ai");
});
test("deadline time is read in the user timezone, not server UTC", () => {
  const e = deterministicEstimate("finish essay by 5pm friday", new Date("2026-12-29T18:00:00Z"), "Europe/Tallinn");
  assert.equal(e.deadline, "2027-01-01T15:00:00.000Z"); // Fri 17:00 Tallinn
});
