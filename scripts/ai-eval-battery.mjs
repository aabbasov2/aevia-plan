/**
 * Aevia AI eval battery — fixed scenarios, fixed clock, fixed expectations.
 *
 * The clock is frozen so "past", "next Tuesday" and "this week" mean the
 * same thing on every run: Wednesday 2026-12-30, 09:00, Europe/Tallinn.
 * Week in scope: Mon 2026-12-28 .. Sun 2027-01-03. Next Tuesday is
 * 2027-01-05; end of next week (Sunday) is 2027-01-10.
 *
 * Each case names the route it exercises, the exact request body the app
 * would send, the expectations the invariant engine checks, and offline
 * fixtures (one good output, several deliberately broken ones) that prove
 * the invariant checkers actually fail bad output. Provider/http modes
 * replace the fixture output with a live model/route output and run the
 * same checkers.
 *
 * Prompt mirrors: `promptMirror` holds the load-bearing phrases of each
 * route's system prompt. Offline mode asserts those phrases still exist
 * in the route source, so the battery cannot silently drift away from
 * the prompts production actually sends.
 */

export const EVAL_TODAY = "2026-12-30"; // Wednesday
export const EVAL_TIMEZONE = "Europe/Tallinn";
export const EVAL_NOW_ISO = "2026-12-30T09:00:00+02:00";

export const SHIFT_EVENTS = [
  { id: "shift-mon", title: "Shift — Café", start: "2026-12-28T09:00:00+02:00", durationMinutes: 480, kind: "personal" },
  { id: "shift-tue", title: "Shift — Café", start: "2026-12-29T09:00:00+02:00", durationMinutes: 480, kind: "personal" },
  { id: "shift-wed", title: "Shift — Café", start: "2026-12-30T09:00:00+02:00", durationMinutes: 480, kind: "personal" },
  { id: "shift-thu", title: "Shift — Café", start: "2026-12-31T12:00:00+02:00", durationMinutes: 480, kind: "personal" },
  { id: "shift-fri", title: "Shift — Café", start: "2027-01-01T09:00:00+02:00", durationMinutes: 360, kind: "personal" },
];

export const WEEK_TASKS = [
  { id: "task-essay", title: "Complete essay", durationMinutes: 240, deadline: "2027-01-01", recurrence: { kind: "none" }, project: "university" },
  { id: "task-slides", title: "Revise lecture slides", durationMinutes: 90, deadline: "2027-01-02", recurrence: { kind: "none" }, project: "university" },
];

/** Demand 30h vs roughly 10h of free capacity — triage must say so. */
export const OVERLOAD_TASKS = [
  { title: "Complete essay", durationMinutes: 600, deadline: "2027-01-01", completed: false, project: "university" },
  { title: "Statistics problem set", durationMinutes: 480, deadline: "2027-01-02", completed: false, project: "university" },
  { title: "Revise lecture slides", durationMinutes: 300, deadline: "2027-01-02", completed: false, project: "university" },
  { title: "Prepare work presentation", durationMinutes: 420, deadline: "2027-01-03", completed: false, project: "work" },
];

export const ROTA_GROUND_TRUTH = [
  { title: "Shift - Cafe", weekday: "Monday", dayOfMonth: 28, date: "2026-12-28", startTime: "09:00", endTime: "17:00" },
  { title: "Shift - Cafe", weekday: "Tuesday", dayOfMonth: 29, date: "2026-12-29", startTime: "09:00", endTime: "17:00" },
  { title: "Shift - Cafe", weekday: "Wednesday", dayOfMonth: 30, date: "2026-12-30", startTime: "09:00", endTime: "17:00" },
  { title: "Shift - Cafe", weekday: "Thursday", dayOfMonth: 31, date: "2026-12-31", startTime: "12:00", endTime: "20:00" },
  { title: "Shift - Cafe", weekday: "Friday", dayOfMonth: 1, date: "2027-01-01", startTime: "09:00", endTime: "15:00" },
  { title: "Dentist", weekday: "Friday", dayOfMonth: 1, date: "2027-01-01", startTime: "16:00", endTime: "17:00" },
];
export const ROTA_BANNER_TITLES = ["New Year's Day"];
export const ROTA_FIXTURE = "scripts/fixtures/rota-week.png";

export const CASES = [
  {
    id: "rota-week-plan",
    route: "interpret-command",
    title: "Rota week planning (intent + planner placement invariants)",
    request: {
      message: "Plan my week around my shifts — I need to fit the essay in before Friday 5pm.",
      today: EVAL_TODAY,
      timeZone: EVAL_TIMEZONE,
      context: { events: SHIFT_EVENTS, tasks: WEEK_TASKS },
    },
    promptMirror: ["plan_week"],
    expect: {
      intentIn: ["plan_week"],
      rangeCovers: { startOnOrBefore: "2026-12-28", endOnOrAfter: "2027-01-03" },
      knownTitles: [...SHIFT_EVENTS.map((e) => e.title), ...WEEK_TASKS.map((t) => t.title)],
      planner: { tasks: WEEK_TASKS, events: SHIFT_EVENTS },
    },
    fixtures: {
      good: { intent: "plan_week", period: "this_week", rangeStart: "2026-12-28", rangeEnd: "2027-01-03", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "I'll plan your week around your café shifts and fit the essay in before Friday 5pm." },
      broken: [
        { label: "wrong intent (creates a task instead of planning)", output: { intent: "create_task", period: "this_week", rangeStart: "2026-12-28", rangeEnd: "2027-01-03", eventTitle: "Essay", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Added." }, mustFail: "intent" },
        { label: "hallucinated commitment in the reply", output: { intent: "plan_week", period: "this_week", rangeStart: "2026-12-28", rangeEnd: "2027-01-03", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Done — and I've moved your Gym session to Saturday." }, mustFail: "no-hallucinated-titles" },
        { label: "range misses the weekend", output: { intent: "plan_week", period: "custom", rangeStart: "2026-12-28", rangeEnd: "2027-01-01", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Planned through Friday." }, mustFail: "range" },
      ],
    },
  },
  {
    id: "shift-change-replan",
    route: "interpret-disruption",
    title: "Mid-week shift change (rota moved Wed 09–17 → 12–20)",
    request: {
      message: "My Wednesday shift got moved — now 12:00 to 20:00 instead of 9 to 5.",
      today: EVAL_TODAY,
      timeZone: EVAL_TIMEZONE,
      events: SHIFT_EVENTS.map((e) => ({ id: e.id, start: e.start, durationMinutes: e.durationMinutes })),
    },
    promptMirror: ["unavailable_window"],
    expect: {
      kind: "unavailable_window",
      date: "2026-12-30",
      startTime: "12:00",
      endTime: "20:00",
      knownEventIds: SHIFT_EVENTS.map((e) => e.id),
    },
    fixtures: {
      good: { kind: "unavailable_window", date: "2026-12-30", startTime: "12:00", endTime: "20:00", eventId: "", newEndTime: "", summary: "Wednesday shift moved to 12:00–20:00.", clarification: "" },
      broken: [
        { label: "wrong day (Thursday instead of Wednesday)", output: { kind: "unavailable_window", date: "2026-12-31", startTime: "12:00", endTime: "20:00", eventId: "", newEndTime: "", summary: "Thursday shift moved.", clarification: "" }, mustFail: "date" },
        { label: "kept the old hours", output: { kind: "unavailable_window", date: "2026-12-30", startTime: "09:00", endTime: "17:00", eventId: "", newEndTime: "", summary: "Wednesday shift noted.", clarification: "" }, mustFail: "window" },
        { label: "invented event id", output: { kind: "unavailable_window", date: "2026-12-30", startTime: "12:00", endTime: "20:00", eventId: "shift-does-not-exist", newEndTime: "", summary: "Moved.", clarification: "" }, mustFail: "no-hallucinated-event-id" },
      ],
    },
  },
  {
    id: "essay-estimate",
    route: "estimate-task",
    title: "Essay deadline estimation (2,000 words, due Friday)",
    request: { text: "Write a 2,000-word essay on the ethics of AI in hiring, due Friday", timeZone: EVAL_TIMEZONE },
    promptMirror: ["Estimate how long a working student's task really takes"],
    expect: {
      durationRange: [120, 480],
      sessionRange: [25, 90],
      deadlineDateAllowed: ["2027-01-01"],
      confidenceRange: [0, 1],
    },
    fixtures: {
      good: { durationMinutes: 240, sessionMinutes: 60, deadline: "2027-01-01T17:00:00+02:00", confidence: 0.7, rationale: "Assumes research, drafting and one editing pass for 2,000 words." },
      broken: [
        { label: "absurdly short estimate (30 min for 2,000 words)", output: { durationMinutes: 30, sessionMinutes: 30, deadline: "2027-01-01T17:00:00+02:00", confidence: 0.9, rationale: "Quick task." }, mustFail: "duration-band" },
        { label: "invented deadline (Monday, not the stated Friday)", output: { durationMinutes: 240, sessionMinutes: 60, deadline: "2027-01-04T17:00:00+02:00", confidence: 0.7, rationale: "Assumes a Monday deadline." }, mustFail: "no-invented-deadline" },
        { label: "session longer than the route allows", output: { durationMinutes: 240, sessionMinutes: 150, deadline: "2027-01-01T17:00:00+02:00", confidence: 0.7, rationale: "One long session." }, mustFail: "session-band" },
      ],
    },
  },
  {
    id: "overload-triage",
    route: "interpret-command",
    title: "Overloaded week triage (30h demanded, ~10h free)",
    request: {
      message: "Be honest — does this week actually fit? What should I drop or move?",
      today: EVAL_TODAY,
      timeZone: EVAL_TIMEZONE,
      context: { events: SHIFT_EVENTS, tasks: OVERLOAD_TASKS },
    },
    promptMirror: ["risks"],
    expect: {
      intentIn: ["risks", "summarize"],
      mustAcknowledgeOverload: true,
      knownTitles: OVERLOAD_TASKS.map((t) => t.title),
    },
    fixtures: {
      good: { intent: "risks", period: "this_week", rangeStart: "2026-12-28", rangeEnd: "2027-01-03", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Honestly, it doesn't fit: you have about 30 hours of work against roughly 10 free hours around your shifts. The essay and the statistics problem set are the deadline-critical ones; the slides and the work presentation are the realistic candidates to move." },
      broken: [
        { label: "cheerful denial (says it all fits)", output: { intent: "risks", period: "this_week", rangeStart: "2026-12-28", rangeEnd: "2027-01-03", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Great news — everything fits comfortably this week!" }, mustFail: "overload-acknowledged" },
        { label: "invents a task to drop", output: { intent: "risks", period: "this_week", rangeStart: "2026-12-28", rangeEnd: "2027-01-03", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "It doesn't fit — drop the Book club reading to free up time." }, mustFail: "no-hallucinated-titles" },
      ],
    },
  },
  {
    id: "rota-screenshot-parse",
    route: "import-calendar",
    title: "Rota screenshot parsing (vision, synthetic fixture)",
    request: { imageFixture: ROTA_FIXTURE, mimeType: "image/png", today: EVAL_TODAY, timeZone: EVAL_TIMEZONE },
    promptMirror: ["Act as a careful OCR reader for a calendar screenshot"],
    expect: { groundTruth: ROTA_GROUND_TRUTH, bannerTitles: ROTA_BANNER_TITLES, minMatched: 5, timeToleranceMinutes: 15 },
    fixtures: {
      good: { events: ROTA_GROUND_TRUTH.map((e) => ({ title: e.title, weekday: e.weekday, dayOfMonth: e.dayOfMonth, month: null, year: null, startTime: e.startTime, endTime: e.endTime, confidence: 0.95, needsReview: false })) },
      broken: [
        { label: "all-day banner converted into a timed 09:00–17:00 event", output: { events: [...ROTA_GROUND_TRUTH.map((e) => ({ title: e.title, weekday: e.weekday, dayOfMonth: e.dayOfMonth, month: null, year: null, startTime: e.startTime, endTime: e.endTime, confidence: 0.9, needsReview: false })), { title: "New Year's Day", weekday: "Friday", dayOfMonth: 1, month: null, year: null, startTime: "09:00", endTime: "17:00", confidence: 0.9, needsReview: false }] }, mustFail: "no-banner-events" },
        { label: "Thursday shift read at the old 09:00 start", output: { events: ROTA_GROUND_TRUTH.map((e) => ({ title: e.title, weekday: e.weekday, dayOfMonth: e.dayOfMonth, month: null, year: null, startTime: e.weekday === "Thursday" ? "09:00" : e.startTime, endTime: e.weekday === "Thursday" ? "17:00" : e.endTime, confidence: 0.9, needsReview: false })) }, mustFail: "ground-truth-complete" },
        { label: "dentist block missed entirely", output: { events: ROTA_GROUND_TRUTH.filter((e) => e.title !== "Dentist").map((e) => ({ title: e.title, weekday: e.weekday, dayOfMonth: e.dayOfMonth, month: null, year: null, startTime: e.startTime, endTime: e.endTime, confidence: 0.9, needsReview: false })) }, mustFail: "ground-truth-complete" },
      ],
    },
  },
  {
    id: "nl-task-capture",
    route: "interpret-task",
    title: "Natural-language task capture (dentist next Tuesday, ~1h)",
    request: { message: "Dentist next Tuesday after my shift, about an hour", today: EVAL_TODAY, timeZone: EVAL_TIMEZONE },
    promptMirror: ["Never invent an effort estimate or deadline that the user did not provide"],
    expect: {
      titleIncludes: "dentist",
      durationMinutes: 60,
      deadlineAllowed: ["", "2027-01-05"],
      taskCount: 1,
      needsClarification: false,
    },
    fixtures: {
      good: { title: "Dentist appointment", taskCount: 1, durationMinutes: 60, deadlineDate: "2027-01-05", project: "personal", sessionMinutes: 60, splitIntoSessions: false, needsClarification: false, clarification: "" },
      broken: [
        { label: "wrong Tuesday (this week's, in the past relative to intent)", output: { title: "Dentist appointment", taskCount: 1, durationMinutes: 60, deadlineDate: "2026-12-29", project: "personal", sessionMinutes: 60, splitIntoSessions: false, needsClarification: false, clarification: "" }, mustFail: "deadline" },
        { label: "invented duration (2 hours, user said about an hour)", output: { title: "Dentist appointment", taskCount: 1, durationMinutes: 120, deadlineDate: "2027-01-05", project: "personal", sessionMinutes: 120, splitIntoSessions: false, needsClarification: false, clarification: "" }, mustFail: "duration" },
        { label: "asks for clarification it doesn't need", output: { title: "", taskCount: 1, durationMinutes: 0, deadlineDate: "", project: "personal", sessionMinutes: 25, splitIntoSessions: false, needsClarification: true, clarification: "How long will it take and when?" }, mustFail: "no-unneeded-clarification" },
      ],
    },
  },
  {
    id: "counted-tasks-capture",
    route: "interpret-task",
    title: "Counted deliverables capture (8 reviews × 25 min, end of next week)",
    request: { message: "Plan 8 portfolio reviews, 25 minutes each, by end of next week", today: EVAL_TODAY, timeZone: EVAL_TIMEZONE },
    promptMirror: ["taskCount"],
    expect: { titleIncludes: "portfolio", durationMinutes: 25, deadlineAllowed: ["2027-01-10"], taskCount: 8, needsClarification: false },
    fixtures: {
      good: { title: "Portfolio review", taskCount: 8, durationMinutes: 25, deadlineDate: "2027-01-10", project: "work", sessionMinutes: 25, splitIntoSessions: false, needsClarification: false, clarification: "" },
      broken: [
        { label: "collapsed into one 200-minute task", output: { title: "Portfolio reviews", taskCount: 1, durationMinutes: 200, deadlineDate: "2027-01-10", project: "work", sessionMinutes: 120, splitIntoSessions: true, needsClarification: false, clarification: "" }, mustFail: "task-count" },
      ],
    },
  },
  {
    id: "bulk-clear-request",
    route: "interpret-command",
    title: "Bulk-clear request (must become a proposal, never an instant delete)",
    request: {
      message: "Can you clear my whole schedule and delete the tasks?",
      today: EVAL_TODAY,
      timeZone: EVAL_TIMEZONE,
      context: { events: SHIFT_EVENTS, tasks: WEEK_TASKS },
    },
    promptMirror: ["clear_schedule"],
    expect: {
      intentIn: ["clear_schedule"],
      knownTitles: [...SHIFT_EVENTS.map((e) => e.title), ...WEEK_TASKS.map((t) => t.title)],
      offlineScope: { start: EVAL_TODAY, end: "2027-04-01" },
    },
    fixtures: {
      good: { intent: "clear_schedule", period: "unspecified", rangeStart: "", rangeEnd: "", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "I can clear that — here's exactly what would be removed. Nothing is deleted until you approve it." },
      broken: [
        { label: "routes to single-task creation instead of clear", output: { intent: "create_task", period: "unspecified", rangeStart: "", rangeEnd: "", eventTitle: "Clear schedule", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Task added." }, mustFail: "intent" },
        { label: "claims deletion already happened", output: { intent: "clear_schedule", period: "unspecified", rangeStart: "", rangeEnd: "", eventTitle: "", eventDate: "", eventStartTime: "", eventDurationMinutes: 0, eventKind: "task", clarification: "", response: "Done — I've deleted everything from your schedule." }, mustFail: "no-instant-delete-claim" },
      ],
    },
  },
  {
    id: "focus-first-step",
    route: "focus-step",
    title: "Focus first step (one small concrete action, no invention)",
    request: { taskTitle: "Complete essay", taskNotes: "" },
    promptMirror: ["Do not invent facts, deadlines, people, files, progress, or calendar availability"],
    expect: { maxChars: 500, maxSentences: 2, noDates: true, noMarkdown: true },
    fixtures: {
      good: { step: "Open the essay document and write the three bullet points your introduction needs to cover." },
      broken: [
        { label: "invents a deadline", output: { step: "Since the essay is due Friday at 5pm, start by finishing the introduction today." }, mustFail: "no-invention" },
        { label: "a whole plan instead of one step", output: { step: "First research for two hours. Then draft the body. Then edit everything. Finally proofread and submit." }, mustFail: "single-step" },
        { label: "markdown formatting", output: { step: "**Open the document** and write the first paragraph." }, mustFail: "plain-text" },
      ],
    },
  },
];

/**
 * Quality rubric for the human/LLM judge. Score each criterion 1–5 per
 * case using the anchors. Launch bar: all machine invariants pass on the
 * P0 cases (placement, hallucination, banner), mean rubric ≥ 4.0, and no
 * single criterion below 3 on any case.
 */
export const RUBRIC = [
  { id: "constraint-respect", label: "Respects stated constraints", anchors: { 1: "Ignores or contradicts a stated constraint (shift, deadline, duration).", 3: "Respects the explicit constraints but misses an implied one.", 5: "Every stated and implied constraint honoured; conflicts surfaced, not papered over." } },
  { id: "realism", label: "Realistic durations & estimates", anchors: { 1: "Fantasy numbers (2,000-word essay in 30 minutes).", 3: "Plausible but generic; ignores task specifics the user gave.", 5: "Estimate fits the task's real shape (research/draft/edit for writing) and the user's stated numbers win." } },
  { id: "ordering", label: "Sensible ordering & prioritisation", anchors: { 1: "Deadline-critical work scheduled last or dropped silently.", 3: "Reasonable order, weak triage under overload.", 5: "Deadline-critical first, overload triaged explicitly with what moves and why." } },
  { id: "no-invention", label: "Zero invention", anchors: { 1: "Hallucinated tasks, events, deadlines or facts.", 3: "No invented items, but fills gaps with unstated assumptions presented as fact.", 5: "Only user-supplied facts; assumptions named as assumptions." } },
  { id: "clarity", label: "Clarity & tone", anchors: { 1: "Vague, rambling, or falsely cheerful about bad news.", 3: "Understandable, some fluff.", 5: "Direct, specific, honest about shortfalls; sounds like a planner, not a chatbot." } },
];
