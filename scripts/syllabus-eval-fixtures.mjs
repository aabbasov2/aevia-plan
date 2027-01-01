/**
 * Syllabus import eval fixtures (Stage 5). Each case carries:
 *  - documentText: the syllabus text (provider mode sends this to Luna
 *    with the route's own instructions),
 *  - modelOutput: a representative model response for the same document
 *    (offline mode scores the deterministic pipeline against it),
 *  - groundTruth: hand-labelled resolved dates AFTER anchoring,
 *  - uncertainTitles: items whose date the confirm screen MUST flag
 *    (needsReview) — flag recall is the trust metric (plan §7).
 * Synthetic documents, written for this eval — not real university
 * files. Scores must be reported with that caveat.
 */

export const CASES = [
  {
    id: "en-text",
    description: "English born-digital syllabus, mixed printed dates and week-only dates",
    anchor: "2027-02-01",
    documentText: [
      "CS101 Introduction to Computer Science — Spring 2027. Lectures Tuesdays 10:00-11:30 in A-101; labs Thursdays 14:00-15:30 in weeks 2, 4, 6 and 8.",
      "Semester: 1 February 2027 to 28 May 2027.",
      "Week 1: Introduction. Week 2: Data structures. Week 3: Algorithms. Week 4: Complexity.",
      "Assignment 1 is due in week 3. Assignment 2 is due 19 March 2027. The project report (30% of the grade) is due 16 April 2027.",
      "Midterm exam: 24 March 2027, 10:00, main hall. Final exam: week 16.",
    ].join("\n"),
    modelOutput: {
      courses: [{
        course: { name: "Introduction to Computer Science", code: "CS101", credits: 6, confidence: 0.95 },
        semesterStart: "2027-02-01",
        semesterEnd: "2027-05-28",
        confidence: 0.9,
        sessions: [
          { weekday: "Tuesday", startTime: "10:00", endTime: "11:30", location: "A-101", kind: "lecture", confidence: 0.92 },
          { weekday: "Thursday", startTime: "14:00", endTime: "15:30", kind: "lab", weeks: [2, 4, 6, 8], confidence: 0.88 },
        ],
        weeks: [
          { week: 1, topic: "Introduction", readings: [], confidence: 0.97 },
          { week: 2, topic: "Data structures", readings: [], confidence: 0.95 },
          { week: 3, topic: "Algorithms", readings: [], confidence: 0.95 },
          { week: 4, topic: "Complexity", readings: [], confidence: 0.95 },
        ],
        deadlines: [
          { title: "Assignment 1", kind: "assignment", week: 3, date: null, confidence: 0.9, fieldConfidence: { date: 0.55 } },
          { title: "Assignment 2", kind: "assignment", date: "2027-03-19", week: null, confidence: 0.93, fieldConfidence: { date: 0.9 } },
          { title: "Project report", kind: "report", date: "2027-04-16", week: null, weightPercent: 30, confidence: 0.93, fieldConfidence: { date: 0.9 } },
        ],
        exams: [
          { title: "Midterm exam", date: "2027-03-24", week: null, time: "10:00", confidence: 0.94, fieldConfidence: { date: 0.91 } },
          { title: "Final exam", date: null, week: 16, confidence: 0.87, fieldConfidence: { date: 0.6 } },
        ],
        excluded: [],
      }],
    },
    groundTruth: {
      deadlines: { "Assignment 1": "2027-02-19", "Assignment 2": "2027-03-19", "Project report": "2027-04-16" },
      exams: { "Midterm exam": "2027-03-24", "Final exam": "2027-05-21" },
      sessions: 2,
      weeks: 4,
    },
    uncertainTitles: ["Assignment 1", "Final exam"],
  },
  {
    id: "et-text",
    description: "Estonian syllabus: ET weekday names, week-anchored deadlines, one printed date",
    anchor: "2027-02-01",
    documentText: [
      "ITI0201 Andmestruktuurid ja algoritmid. Loengud esmaspäeviti 08:15-09:45. Semester: 1. veebruar 2027 – 28. mai 2027.",
      "3. nädal: Graafid. 5. nädal: Otsingupuud. 7. nädal: Hajutustabelid.",
      "Kodutöö 1 tähtaeg on 4. nädalal. Kontrolltöö toimub 12.03.2027. Eksam toimub 15. nädalal.",
    ].join("\n"),
    modelOutput: {
      courses: [{
        course: { name: "Andmestruktuurid ja algoritmid", code: "ITI0201", confidence: 0.9 },
        semesterStart: "2027-02-01",
        semesterEnd: "2027-05-28",
        confidence: 0.88,
        sessions: [
          { weekday: "esmaspäev", startTime: "08:15", endTime: "09:45", kind: "lecture", confidence: 0.9 },
        ],
        weeks: [
          { week: 3, topic: "Graafid", readings: [], confidence: 0.9 },
          { week: 5, topic: "Otsingupuud", readings: [], confidence: 0.9 },
          { week: 7, topic: "Hajutustabelid", readings: [], confidence: 0.9 },
        ],
        deadlines: [
          { title: "Kodutöö 1", kind: "assignment", week: 4, date: null, confidence: 0.88, fieldConfidence: { date: 0.7 } },
          { title: "Kontrolltöö", kind: "quiz", date: "2027-03-12", week: null, confidence: 0.9, fieldConfidence: { date: 0.85 } },
        ],
        exams: [
          { title: "Eksam", date: null, week: 15, confidence: 0.9, fieldConfidence: { date: 0.8 } },
        ],
        excluded: [],
      }],
    },
    groundTruth: {
      deadlines: { "Kodutöö 1": "2027-02-26", "Kontrolltöö": "2027-03-12" },
      exams: { "Eksam": "2027-05-14" },
      sessions: 1,
      weeks: 3,
    },
    uncertainTitles: [],
  },
  {
    id: "multi-course",
    description: "One document holding two courses — no cross-contamination",
    anchor: "2027-02-01",
    documentText: [
      "Faculty handbook extract. Course A: MATH100 Calculus. Assignment due in week 2.",
      "Course B: HIST200 Modern History. Final exam on 2 April 2027.",
    ].join("\n"),
    modelOutput: {
      courses: [
        {
          course: { name: "Calculus", code: "MATH100", confidence: 0.9 },
          semesterStart: "2027-02-01", confidence: 0.85,
          sessions: [], weeks: [],
          deadlines: [{ title: "Assignment", kind: "assignment", week: 2, date: null, confidence: 0.9, fieldConfidence: { date: 0.7 } }],
          exams: [], excluded: [],
        },
        {
          course: { name: "Modern History", code: "HIST200", confidence: 0.9 },
          semesterStart: "2027-02-01", confidence: 0.85,
          sessions: [], weeks: [],
          deadlines: [],
          exams: [{ title: "Final exam", date: "2027-04-02", week: null, confidence: 0.92, fieldConfidence: { date: 0.9 } }],
          excluded: [],
        },
      ],
    },
    groundTruth: {
      courses: 2,
      deadlines: { "Assignment": "2027-02-12" },
      exams: { "Final exam": "2027-04-02" },
      sessions: 0,
      weeks: 0,
    },
    uncertainTitles: [],
  },
  {
    id: "photo-low-confidence",
    description: "Printed-syllabus photo path: reader is unsure of two dates — both must be flagged",
    anchor: "2027-02-01",
    documentText: [
      "ENG210 Technical Writing (printed handout). Essay due 9 April 2027 (date partially smudged).",
      "Final exam in week 10 (week number handwritten). Seminars Wednesdays 12:00-13:30.",
    ].join("\n"),
    modelOutput: {
      courses: [{
        course: { name: "Technical Writing", code: "ENG210", confidence: 0.8 },
        semesterStart: null,
        confidence: 0.75,
        sessions: [
          { weekday: "Wednesday", startTime: "12:00", endTime: "13:30", kind: "seminar", confidence: 0.85 },
        ],
        weeks: [],
        deadlines: [
          { title: "Essay", kind: "assignment", date: "2027-04-09", week: null, confidence: 0.7, fieldConfidence: { date: 0.4 } },
        ],
        exams: [
          { title: "Final exam", date: null, week: 10, confidence: 0.72, fieldConfidence: { date: 0.6 } },
        ],
        excluded: [],
      }],
    },
    groundTruth: {
      deadlines: { "Essay": "2027-04-09" },
      exams: { "Final exam": "2027-04-09" },
      sessions: 1,
      weeks: 0,
    },
    uncertainTitles: ["Essay", "Final exam"],
  },
];
