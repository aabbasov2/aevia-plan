import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mondayOfWeek,
  normalizeSyllabus,
  parseSyllabusWeekday,
  resolveSyllabusDates,
} from "./ai-parse.ts";

const EN_SYLLABUS = {
  course: { name: "Introduction to Computer Science", code: "CS101", institution: "Example University", credits: 6, confidence: 0.95 },
  semesterStart: "2027-02-01",
  semesterEnd: "2027-05-28",
  confidence: 0.9,
  sessions: [
    { weekday: "Tuesday", startTime: "10:00", endTime: "11:30", location: "A-101", kind: "lecture", confidence: 0.92 },
    { weekday: "Thursday", startTime: "14:00", endTime: "15:30", kind: "lab", weeks: [2, 4, 6, 8], confidence: 0.88 },
    { weekday: "Funday", startTime: "10:00", endTime: "11:00", confidence: 0.9 },
  ],
  weeks: [
    { week: 2, topic: "Data structures", readings: ["Chapter 4"], confidence: 0.9 },
    { week: 1, topic: "Introduction", readings: [], confidence: 0.97 },
  ],
  deadlines: [
    { title: "Assignment 1", kind: "assignment", week: 3, confidence: 0.9, fieldConfidence: { date: 0.55 } },
    { title: "Project report", kind: "report", date: "2027-04-16", weightPercent: 30, confidence: 0.93, fieldConfidence: { date: 0.9 } },
    { title: "Undated quiz", kind: "quiz", confidence: 0.8 },
    { title: "Broken date task", kind: "assignment", date: "2027-02-30", confidence: 0.85 },
  ],
  exams: [
    { title: "Midterm exam", date: "2027-03-24", time: "10:00", location: "Main hall", confidence: 0.94, fieldConfidence: { date: 0.91 } },
    { title: "Final exam", week: 16, confidence: 0.87, fieldConfidence: { date: 0.6 } },
  ],
  excluded: [{ title: "Office hours by appointment", reason: "Not a scheduled course item" }],
};

describe("syllabus normalizer — English syllabus", () => {
  const [course] = normalizeSyllabus(EN_SYLLABUS);
  it("keeps the course identity and drops the impossible session", () => {
    assert.equal(course.course.name, "Introduction to Computer Science");
    assert.equal(course.course.code, "CS101");
    assert.equal(course.sessions.length, 2);
    assert.equal(course.sessions[0].weekday, 2); // Tuesday
    assert.deepEqual(course.sessions[1].weeks, [2, 4, 6, 8]);
  });
  it("sorts weeks and keeps readings", () => {
    assert.deepEqual(course.weeks.map((week) => week.week), [1, 2]);
    assert.deepEqual(course.weeks[1].readings, ["Chapter 4"]);
  });
  it("flags week-only and undatable deadlines for review", () => {
    const [assignment, report, undated, broken] = course.deadlines;
    assert.equal(assignment.date, null);
    assert.equal(assignment.week, 3);
    assert.equal(assignment.needsReview, true); // dateConfidence 0.55 < 0.65
    assert.equal(report.date, "2027-04-16");
    assert.equal(report.needsReview, false);
    assert.equal(undated.needsReview, true);
    assert.equal(broken.date, null); // 2027-02-30 is not a real date
    assert.equal(broken.dateConfidence, 0);
    assert.equal(broken.needsReview, true);
  });
  it("carries the excluded list through", () => {
    assert.equal(course.excluded.length, 1);
    assert.equal(course.excluded[0].title, "Office hours by appointment");
  });
});

describe("syllabus normalizer — anchoring", () => {
  const [course] = normalizeSyllabus(EN_SYLLABUS);
  const resolved = resolveSyllabusDates(course, "2027-02-01"); // a Monday
  it("resolves week-only deadlines to that week's Friday", () => {
    const assignment = resolved.deadlines.find((item) => item.title === "Assignment 1");
    assert.equal(assignment?.resolvedDate, "2027-02-19"); // Friday of week 3
    assert.equal(assignment?.dateDerived, true);
    const final = resolved.exams.find((item) => item.title === "Final exam");
    assert.equal(final?.resolvedDate, "2027-05-21"); // Friday of week 16
  });
  it("never overrides a printed absolute date", () => {
    const report = resolved.deadlines.find((item) => item.title === "Project report");
    assert.equal(report?.resolvedDate, "2027-04-16");
    assert.equal(report?.dateDerived, false);
  });
  it("leaves undatable items unresolved instead of inventing a date", () => {
    const undated = resolved.deadlines.find((item) => item.title === "Undated quiz");
    assert.equal(undated?.resolvedDate, null);
  });
  it("computes session first/last dates from weeks and semester end", () => {
    const lecture = resolved.sessions.find((session) => session.kind === "lecture");
    assert.equal(lecture?.firstDate, "2027-02-02"); // first Tuesday
    assert.equal(lecture?.lastDate, "2027-05-25"); // last Tuesday on/before 28 May
    const lab = resolved.sessions.find((session) => session.kind === "lab");
    assert.equal(lab?.firstDate, "2027-02-11"); // Thursday of week 2
    assert.equal(lab?.lastDate, "2027-03-25"); // Thursday of week 8
  });
  it("anchors week topics to Mondays and Fridays", () => {
    const week2 = resolved.weeks.find((week) => week.week === 2);
    assert.equal(week2?.weekStart, "2027-02-08");
    assert.equal(week2?.friday, "2027-02-12");
  });
  it("normalises a mid-week anchor to its Monday", () => {
    assert.equal(mondayOfWeek("2027-02-03"), "2027-02-01"); // Wednesday -> Monday
    assert.equal(mondayOfWeek("2027-02-01"), "2027-02-01");
    const shifted = resolveSyllabusDates(course, "2027-02-03");
    assert.equal(shifted.semesterStart, "2027-02-01");
  });
});

describe("syllabus normalizer — Estonian syllabus", () => {
  it("parses Estonian weekday names", () => {
    assert.equal(parseSyllabusWeekday("esmaspäev"), 1);
    assert.equal(parseSyllabusWeekday("Kolmapäev"), 3);
    assert.equal(parseSyllabusWeekday("reede"), 5);
    assert.equal(parseSyllabusWeekday("pühapäev"), 0);
    assert.equal(parseSyllabusWeekday("laupäev"), 6);
    assert.equal(parseSyllabusWeekday(7), 0); // ISO Sunday
    assert.equal(parseSyllabusWeekday("nonsense"), null);
  });
  it("normalizes an Estonian course end to end", () => {
    const [course] = normalizeSyllabus({
      course: { name: "Andmestruktuurid ja algoritmid", code: "ITI0201", confidence: 0.9 },
      semesterStart: "2027-02-01",
      sessions: [{ weekday: "esmaspäev", startTime: "08:15", endTime: "09:45", kind: "lecture", confidence: 0.9 }],
      weeks: [{ week: 3, topic: "Graafid", readings: ["Peatükk 7"], confidence: 0.9 }],
      deadlines: [{ title: "Kodutöö 1", kind: "assignment", week: 4, confidence: 0.88, fieldConfidence: { date: 0.7 } }],
      exams: [{ title: "Eksam", week: 15, confidence: 0.9, fieldConfidence: { date: 0.8 } }],
    });
    assert.equal(course.sessions[0].weekday, 1);
    const resolved = resolveSyllabusDates(course, course.semesterStart!);
    assert.equal(resolved.deadlines[0].resolvedDate, "2027-02-26"); // Friday of week 4
    assert.equal(resolved.exams[0].resolvedDate, "2027-05-14"); // Friday of week 15
    assert.equal(resolved.sessions[0].firstDate, "2027-02-01"); // Monday itself
  });
});

describe("syllabus normalizer — multi-course + junk resistance", () => {
  it("returns every course in a multi-course file", () => {
    const courses = normalizeSyllabus({ courses: [EN_SYLLABUS, EN_SYLLABUS] });
    assert.equal(courses.length, 2);
  });
  it("drops nameless and contentless courses", () => {
    assert.equal(normalizeSyllabus({ course: { name: "" }, weeks: [{ week: 1, topic: "X" }] }).length, 0);
    assert.equal(normalizeSyllabus({ course: { name: "Empty course" } }).length, 0);
    assert.equal(normalizeSyllabus(null).length, 0);
    assert.equal(normalizeSyllabus("garbage").length, 0);
  });
  it("clamps poison values", () => {
    const [course] = normalizeSyllabus({
      course: { name: "Poison", confidence: 7 },
      deadlines: [{ title: "Huge", date: "2027-03-01", weightPercent: 400, durationMinutes: 99999, confidence: 2 }],
    });
    assert.equal(course.course.confidence, 1);
    assert.equal(course.deadlines[0].weightPercent, 100);
    assert.equal(course.deadlines[0].durationMinutes, 480);
  });
});
