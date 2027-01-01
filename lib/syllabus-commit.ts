import type { ResolvedSyllabus } from "./ai-parse.ts";
import { SYLLABUS_IMPORT_SOURCE } from "./import-batch.ts";
import type { CalendarEvent, CalendarEventRecurrence } from "./types.ts";

/**
 * Syllabus commit mapping (plan §4): a resolved syllabus becomes
 * ordinary tasks + calendar events — no course entity, no new tables.
 * Sessions become ONE recurring event per weekly slot; deadlines and
 * exams become a task (via an all-day marker event carrying taskSpec)
 * on their date; weekly topics become a task due that week's Friday.
 * Because every syllabus task carries its OWN week's deadline, the
 * week-by-week planner spreads the work across the semester on its own.
 */

export type SyllabusItemGroup = "session" | "deadline" | "exam" | "week";

export type SyllabusReviewItem = {
  key: string;
  group: SyllabusItemGroup;
  title: string;
  /** YYYY-MM-DD — session first date, deadline/exam date, or week Friday. */
  date: string;
  startTime: string;
  durationMinutes: number;
  kind: "meeting" | "task";
  allDay: boolean;
  recurrence?: CalendarEventRecurrence;
  taskSpec?: { durationMinutes: number; notes?: string };
  needsReview: boolean;
  note?: string;
};

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const SESSION_KIND_LABELS: Record<string, string> = {
  lecture: "Lecture",
  seminar: "Seminar",
  lab: "Lab",
  other: "Session",
};

export function coursePrefix(course: { name: string; code?: string }): string {
  return (course.code?.trim() || course.name).slice(0, 80);
}

function minutesBetween(startTime: string, endTime: string): number {
  const [sh, sm] = startTime.split(":").map(Number);
  const [eh, em] = endTime.split(":").map(Number);
  return Math.max(5, eh * 60 + em - (sh * 60 + sm));
}

export const DEFAULT_DEADLINE_TASK_MINUTES = 120;
export const DEFAULT_EXAM_TASK_MINUTES = 180;
export const DEFAULT_WEEK_TASK_MINUTES = 90;

export function buildSyllabusReviewItems(resolved: ResolvedSyllabus): SyllabusReviewItem[] {
  const prefix = coursePrefix(resolved.course);
  const items: SyllabusReviewItem[] = [];

  resolved.sessions.forEach((session, index) => {
    const label = SESSION_KIND_LABELS[session.kind] ?? "Session";
    const notes: string[] = [];
    if (session.location) notes.push(session.location);
    items.push({
      key: `session-${index}`,
      group: "session",
      title: `${prefix} ${label} (${WEEKDAY_SHORT[session.weekday]})`,
      date: session.firstDate,
      startTime: session.startTime,
      durationMinutes: minutesBetween(session.startTime, session.endTime),
      kind: "meeting",
      allDay: false,
      recurrence: {
        frequency: "weekly",
        daysOfWeek: [session.weekday],
        until: new Date(`${session.lastDate}T${session.endTime}`).toISOString(),
      },
      needsReview: session.needsReview,
      note: notes.join(" · ") || undefined,
    });
  });

  resolved.deadlines.forEach((item, index) => {
    if (!item.resolvedDate) return; // undatable: surfaced in review counts, never committed dateless
    const notes: string[] = [];
    if (item.weightPercent) notes.push(`Worth ${item.weightPercent}% of the course grade.`);
    if (item.time) notes.push(`Due ${item.time}.`);
    items.push({
      key: `deadline-${index}`,
      group: "deadline",
      title: `${prefix}: ${item.title}`,
      date: item.resolvedDate,
      startTime: "00:00",
      durationMinutes: 1440,
      kind: "task",
      allDay: true,
      taskSpec: {
        durationMinutes: item.durationMinutes ?? DEFAULT_DEADLINE_TASK_MINUTES,
        notes: notes.join(" ") || undefined,
      },
      needsReview: item.needsReview,
      note: item.dateDerived && item.week !== null ? `Date set from week ${item.week} — check it against your course outline.` : undefined,
    });
  });

  resolved.exams.forEach((item, index) => {
    if (!item.resolvedDate) return;
    const notes: string[] = [];
    if (item.location) notes.push(item.location);
    if (item.time) notes.push(`Starts ${item.time}.`);
    items.push({
      key: `exam-${index}`,
      group: "exam",
      // An exam is a deadline in the timeline (plan: no separate mode) —
      // same task + all-day marker shape as every other deadline.
      title: `${prefix}: ${item.title}`,
      date: item.resolvedDate,
      startTime: "00:00",
      durationMinutes: 1440,
      kind: "task",
      allDay: true,
      taskSpec: {
        durationMinutes: item.durationMinutes ?? DEFAULT_EXAM_TASK_MINUTES,
        notes: notes.join(" ") || undefined,
      },
      needsReview: item.needsReview,
      note: item.dateDerived && item.week !== null ? `Date set from week ${item.week} — check it against your course outline.` : undefined,
    });
  });

  resolved.weeks.forEach((week, index) => {
    items.push({
      key: `week-${index}`,
      group: "week",
      title: `${prefix} Week ${week.week}: ${week.topic}`,
      date: week.friday,
      startTime: "00:00",
      durationMinutes: 1440,
      kind: "task",
      allDay: true,
      taskSpec: {
        durationMinutes: DEFAULT_WEEK_TASK_MINUTES,
        notes: week.readings.length ? `Readings: ${week.readings.join("; ")}` : undefined,
      },
      needsReview: week.needsReview,
    });
  });

  return items;
}

/** Convert one reviewed item into the event written at commit time. */
export function syllabusReviewItemToEvent(
  item: SyllabusReviewItem,
  batchId: string,
): Omit<CalendarEvent, "id"> {
  return {
    title: item.title.slice(0, 300),
    start: new Date(`${item.date}T${item.startTime}`).toISOString(),
    durationMinutes: item.durationMinutes,
    kind: item.kind,
    allDay: item.allDay || undefined,
    allDayDate: item.allDay ? item.date : undefined,
    recurrence: item.recurrence,
    taskSpec: item.taskSpec,
    origin: "user",
    locked: true,
    project: "university",
    importSource: SYLLABUS_IMPORT_SOURCE,
    importBatchId: batchId,
  };
}

/**
 * Batch ids of earlier syllabus imports of the same course (plan §7
 * duplicate mitigation): re-importing offers "replace" — undo the old
 * batch, commit the new one — instead of doubling every task.
 */
export function syllabusBatchIdsForCourse(events: CalendarEvent[], courseLabel: string): string[] {
  const prefix = `${courseLabel}:`;
  const sessionPrefix = `${courseLabel} `;
  const batchIds = new Set<string>();
  for (const event of events) {
    if (event.importSource !== SYLLABUS_IMPORT_SOURCE || !event.importBatchId) continue;
    if (event.title.startsWith(prefix) || event.title.startsWith(sessionPrefix)) batchIds.add(event.importBatchId);
  }
  return [...batchIds];
}
