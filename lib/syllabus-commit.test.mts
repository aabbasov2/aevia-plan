import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeSyllabus, resolveSyllabusDates } from "./ai-parse.ts";
import { SYLLABUS_IMPORT_SOURCE } from "./import-batch.ts";
import {
  buildSyllabusReviewItems,
  syllabusBatchIdsForCourse,
  syllabusReviewItemToEvent,
} from "./syllabus-commit.ts";
import type { CalendarEvent } from "./types.ts";

const resolved = resolveSyllabusDates(normalizeSyllabus({
  course: { name: "Introduction to Computer Science", code: "CS101", confidence: 0.95 },
  semesterStart: "2027-02-01",
  semesterEnd: "2027-05-28",
  sessions: [{ weekday: "Tuesday", startTime: "10:00", endTime: "11:30", kind: "lecture", confidence: 0.92 }],
  weeks: [{ week: 1, topic: "Introduction", readings: ["Chapter 1"], confidence: 0.97 }],
  deadlines: [{ title: "Assignment 1", kind: "assignment", week: 3, confidence: 0.9, fieldConfidence: { date: 0.5 } }],
  exams: [{ title: "Midterm exam", date: "2027-03-24", confidence: 0.94, fieldConfidence: { date: 0.9 } }],
})[0], "2027-02-01");

describe("syllabus commit mapping", () => {
  const items = buildSyllabusReviewItems(resolved);
  it("maps sessions to one recurring weekly event", () => {
    const session = items.find((item) => item.group === "session");
    assert.equal(session?.title, "CS101 Lecture (Tue)");
    assert.equal(session?.date, "2027-02-02");
    assert.equal(session?.durationMinutes, 90);
    assert.equal(session?.recurrence?.frequency, "weekly");
    assert.deepEqual(session?.recurrence?.daysOfWeek, [2]);
    assert.ok(session?.recurrence?.until?.startsWith("2027-05-25"));
  });
  it("maps deadlines to a task + all-day marker with the work estimate in taskSpec", () => {
    const deadline = items.find((item) => item.group === "deadline");
    assert.equal(deadline?.title, "CS101: Assignment 1");
    assert.equal(deadline?.date, "2027-02-19"); // Friday of week 3
    assert.equal(deadline?.allDay, true);
    assert.equal(deadline?.kind, "task");
    assert.equal(deadline?.taskSpec?.durationMinutes, 120); // stated default
    assert.match(deadline?.note ?? "", /week 3/);
  });
  it("maps exams with the same shape as deadlines (no separate mode)", () => {
    const exam = items.find((item) => item.group === "exam");
    assert.equal(exam?.date, "2027-03-24");
    assert.equal(exam?.kind, "task");
    assert.equal(exam?.taskSpec?.durationMinutes, 180);
  });
  it("maps weekly topics to tasks due that week's Friday, readings in notes", () => {
    const week = items.find((item) => item.group === "week");
    assert.equal(week?.title, "CS101 Week 1: Introduction");
    assert.equal(week?.date, "2027-02-05"); // Friday of week 1
    assert.equal(week?.taskSpec?.durationMinutes, 90);
    assert.match(week?.taskSpec?.notes ?? "", /Chapter 1/);
  });
  it("converts items to batch-tagged events", () => {
    const event = syllabusReviewItemToEvent(items[0], "imp-test-1");
    assert.equal(event.importSource, SYLLABUS_IMPORT_SOURCE);
    assert.equal(event.importBatchId, "imp-test-1");
    assert.equal(event.project, "university");
    assert.equal(event.locked, true);
  });
  it("finds previous import batches of the same course for replace", () => {
    const events = items.map((item, index) => ({
      ...syllabusReviewItemToEvent(item, "imp-old-9"),
      id: `e-${index}`,
    })) as CalendarEvent[];
    assert.deepEqual(syllabusBatchIdsForCourse(events, "CS101"), ["imp-old-9"]);
    assert.deepEqual(syllabusBatchIdsForCourse(events, "OTHER"), []);
    const otherSource = events.map((event) => ({ ...event, importSource: "rota-photo import" }));
    assert.deepEqual(syllabusBatchIdsForCourse(otherSource, "CS101"), []);
  });
});
