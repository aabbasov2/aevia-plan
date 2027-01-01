"use client";

import { aiFetch } from "@/lib/ai-busy";
import { useMemo, useRef, useState } from "react";
import { CalendarDays, Check, ChevronLeft, ChevronRight, FileImage, FileText, ImagePlus, LoaderCircle, Plus, Sparkles, Trash2, Undo2, Upload, X } from "lucide-react";
import { AiDisclosure } from "@/components/privacy/AiDisclosure";
import { addDays, addMonths, subDays } from "date-fns";
import type { CalendarEvent, CalendarEventRecurrence } from "@/lib/types";
import { LOW_CONFIDENCE_THRESHOLD, resolveSyllabusDates, type CourseSyllabus } from "@/lib/ai-parse";
import { createImportBatchId, ROTA_PHOTO_IMPORT_SOURCE, SYLLABUS_IMPORT_SOURCE } from "@/lib/import-batch";
import { buildSyllabusReviewItems, coursePrefix, syllabusBatchIdsForCourse } from "@/lib/syllabus-commit";
import { calendarEventInterval, findCalendarOverlaps } from "@/lib/calendar-conflicts";
import { markIcsImportSelection, parseIcsCalendarDetailed } from "@/lib/ics-import";
import { ImportWeekOverlay } from "./ImportWeekOverlay";
import { useEscapeClose } from "@/components/ui/useEscapeClose";

type ImportKind = Extract<CalendarEvent["kind"], "meeting" | "task" | "focus">;
type FieldConfidence = { title: number; date: number; start: number; duration: number };
type ExtractedEvent = {
  id: string;
  title: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  kind: ImportKind;
  confidence: number;
  /** Screenshot imports only: per-field certainty from the reader. */
  fieldConfidence?: FieldConfidence;
  /** Screenshot imports only: the reader's raw observation, if any. */
  note?: string;
  needsReview: boolean;
  selected: boolean;
  allDay?: boolean;
  allDayDate?: string;
  icsUid?: string;
  alreadyImported?: boolean;
  availability?: "free";
  /** Syllabus imports only: recurring class sessions. */
  recurrence?: CalendarEventRecurrence;
  /** Syllabus imports only: the linked task's real estimate + notes. */
  taskSpec?: { durationMinutes: number; notes?: string };
  /** Syllabus imports only: which group the review list sorts by. */
  group?: "session" | "deadline" | "exam" | "week";
};
type Step = "upload" | "review" | "preview" | "success";
type ImportOverlap = {
  key: string;
  title: string;
  start: number;
  end: number;
  source: "existing" | "import";
};

const KIND_LABELS: Record<ImportKind, string> = { meeting: "Meeting", task: "Task", focus: "Focus" };
const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_FILE_SIZE = 8 * 1024 * 1024;

export function CalendarImportModal({ open, onClose, events, onImport, onUndoImport }: {
  open: boolean;
  onClose: () => void;
  events: CalendarEvent[];
  onImport: (events: Array<Omit<CalendarEvent, "id">>) => void;
  /** Undo one approved screenshot-import batch through the store's
   * standard delete paths. Optional: without it the success step simply
   * offers no undo. */
  onUndoImport?: (batchId: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const icsInputRef = useRef<HTMLInputElement>(null);
  const syllabusInputRef = useRef<HTMLInputElement>(null);
  const [step, setStep] = useState<Step>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [items, setItems] = useState<ExtractedEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState("");
  const [importNotice, setImportNotice] = useState("");
  const [overlapsAcknowledged, setOverlapsAcknowledged] = useState(false);
  const [rangeStart, setRangeStart] = useState(() => toLocalDateValue(new Date()));
  const [rangeEnd, setRangeEnd] = useState(() => toLocalDateValue(subDays(addMonths(new Date(), 1), 1)));
  const [rangePreset, setRangePreset] = useState<string | null>("month");
  const [excluded, setExcluded] = useState<Array<{ title: string; reason: string }>>([]);
  const [sourceKind, setSourceKind] = useState<"screenshot" | "ics" | "syllabus">("screenshot");
  const [syllabusCourses, setSyllabusCourses] = useState<CourseSyllabus[]>([]);
  const [syllabusCourseIndex, setSyllabusCourseIndex] = useState(0);
  const [semesterStart, setSemesterStart] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [replaceBatchId, setReplaceBatchId] = useState("");
  const [replaceConfirmed, setReplaceConfirmed] = useState(false);
  const [lastImportSource, setLastImportSource] = useState(ROTA_PHOTO_IMPORT_SOURCE);
  const [lastBatchId, setLastBatchId] = useState("");
  const [importedCount, setImportedCount] = useState(0);
  const [importUndone, setImportUndone] = useState(false);

  const selectedItems = useMemo(() => items.filter((item) => item.selected), [items]);
  const missingDetails = selectedItems.some((item) =>
    !item.title.trim() || !parseLocalDateInput(item.date) || !item.startTime ||
    !(item.durationMinutes >= 5) || item.durationMinutes > 10080);
  const needsReview = selectedItems.some((item) => item.needsReview);
  const overlaps = useMemo(() => {
    const collisions = new Map<string, ImportOverlap[]>();
    const sourceById = new Map<string, { itemId: string; source: "existing" | "import" }>();
    const importEvents = selectedItems.flatMap((item) => {
      if (!item.startTime || item.durationMinutes < 5) return [];
      const startDate = new Date(`${item.date}T${item.startTime}`);
      if (!Number.isFinite(startDate.getTime())) return [];
      const id = `import:${item.id}`;
      sourceById.set(id, { itemId: item.id, source: "import" });
      return [{
        id,
        title: item.title,
        start: startDate.toISOString(),
        durationMinutes: item.durationMinutes,
        kind: item.kind,
        allDay: item.allDay,
        allDayDate: item.allDayDate,
        availability: item.availability,
        origin: "user" as const,
      } satisfies CalendarEvent];
    });
    const existingEvents = events.map((event) => {
      const id = `existing:${event.id}`;
      sourceById.set(id, { itemId: "", source: "existing" });
      return { ...event, id };
    });
    const intervals = importEvents.map(calendarEventInterval).filter((interval): interval is { start: number; end: number } => Boolean(interval));
    const rangeStart = intervals.length ? Math.min(...intervals.map((interval) => interval.start)) : Number.NEGATIVE_INFINITY;
    const rangeEnd = intervals.length ? Math.max(...intervals.map((interval) => interval.end)) : Number.POSITIVE_INFINITY;
    for (const overlap of findCalendarOverlaps([...existingEvents, ...importEvents], rangeStart, rangeEnd)) {
      const first = sourceById.get(overlap.first.id);
      const second = sourceById.get(overlap.second.id);
      if (!first || !second || (first.source === "existing" && second.source === "existing")) continue;
      const add = (owner: typeof first, other: typeof second, otherEvent: CalendarEvent) => {
        if (owner.source !== "import") return;
        const current = collisions.get(owner.itemId) ?? [];
        current.push({
          key: overlap.key,
          title: other.source === "import"
            ? selectedItems.find((item) => item.id === other.itemId)?.title ?? otherEvent.title
            : otherEvent.title,
          start: overlap.start,
          end: overlap.end,
          source: other.source,
        });
        collisions.set(owner.itemId, current);
      };
      add(first, second, overlap.second);
      add(second, first, overlap.first);
    }
    return collisions;
  }, [events, selectedItems]);
  const overlapCount = useMemo(
    () => new Set([...overlaps.values()].flatMap((items) => items.map((item) => item.key))).size,
    [overlaps]
  );

  useEscapeClose(open, () => { reset(); onClose(); });

  if (!open) return null;

  function reset() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setStep("upload"); setFile(null); setPreviewUrl(""); setItems([]); setBusy(false); setError(""); setImportNotice(""); setOverlapsAcknowledged(false);
    setExcluded([]); setLastBatchId(""); setImportedCount(0); setImportUndone(false);
    setSyllabusCourses([]); setSyllabusCourseIndex(0); setSemesterStart(""); setPasteText(""); setReplaceBatchId(""); setReplaceConfirmed(false); setLastImportSource(ROTA_PHOTO_IMPORT_SOURCE);
  }
  function close() { reset(); onClose(); }

  function chooseRange(days: number | "month") {
    const start = parseLocalDateInput(rangeStart) ?? new Date();
    setRangeStart(toLocalDateValue(start));
    setRangeEnd(toLocalDateValue(days === "month" ? subDays(addMonths(start, 1), 1) : addDays(start, days - 1)));
    setRangePreset(days === "month" ? "month" : String(days));
    setError("");
  }

  function updateRangeStart(value: string) {
    setRangeStart(value);
    setRangePreset(null);
    const start = parseLocalDateInput(value);
    const end = parseLocalDateInput(rangeEnd);
    if (start && end && end < start) setRangeEnd(value);
    setError("");
  }

  function updateRangeEnd(value: string) {
    setRangeEnd(value);
    setRangePreset(null);
    setError("");
  }

  function handleFile(nextFile: File) {
    if (nextFile.name.toLowerCase().endsWith(".ics") || nextFile.type === "text/calendar") {
      void analyzeIcs(nextFile);
      return;
    }
    const lowerName = nextFile.name.toLowerCase();
    if (lowerName.endsWith(".pdf") || lowerName.endsWith(".docx")
      || nextFile.type === "application/pdf"
      || nextFile.type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      void analyzeSyllabusFile(nextFile);
      return;
    }
    void analyzeScreenshot(nextFile);
  }

  async function analyzeIcs(nextFile: File) {
    setError("");
    setSourceKind("ics");
    setExcluded([]);
    setOverlapsAcknowledged(false);
    const start = parseLocalDateInput(rangeStart);
    const end = parseLocalDateInput(rangeEnd);
    if (!start || !end || end < start) { setError("Choose a valid date range before importing the .ics file."); return; }
    if ((end.getTime() - start.getTime()) / 86400000 > 366) { setError("Choose an import range of one year or less."); return; }
    if (nextFile.size > MAX_FILE_SIZE) { setError("This calendar file is larger than 8 MB. Choose a smaller .ics file."); return; }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl("");
    setFile(nextFile);
    setBusy(true);
    try {
      const parsed = parseIcsCalendarDetailed(await nextFile.text(), rangeStart, rangeEnd);
      if (!parsed.items.length) {
        throw new Error(parsed.skipped[0]
          ? `No importable events in this file. First problem: ${parsed.skipped[0].title} — ${parsed.skipped[0].reason}.`
          : "No importable events were found in this .ics file.");
      }
      // Re-import dedupe: already-imported items arrive deselected.
      // Identity-based marking keeps exactly one copy of an in-file
      // duplicate selected (QA P2).
      const marked = markIcsImportSelection(parsed.items, events);
      const alreadyImported = marked.filter((entry) => entry.alreadyImported);
      setItems(marked.map(({ item, alreadyImported: already, selected }, index) => ({
        ...item,
        id: "ics-" + index,
        alreadyImported: already,
        selected,
      })));
      const notices: string[] = [];
      if (alreadyImported.length) notices.push(`${alreadyImported.length} item(s) already imported and deselected.`);
      if (parsed.skipped.length) notices.push(`${parsed.skipped.length} event(s) could not be read and were skipped (${parsed.skipped.slice(0, 3).map((entry) => `${entry.title}: ${entry.reason}`).join("; ")}).`);
      if (parsed.truncated) notices.push("This file has more than 500 events in range; only the first 500 are shown. Import a shorter range for the rest.");
      setImportNotice(notices.join(" "));
      setStep("review");
    } catch (e) {
      setFile(null);
      setError(e instanceof Error ? e.message : "Aevia couldn’t read this .ics file.");
    } finally { setBusy(false); }
  }

  async function analyzeScreenshot(nextFile: File) {
    setError("");
    setSourceKind("screenshot");
    setExcluded([]);
    setOverlapsAcknowledged(false);
    if (!ACCEPTED_TYPES.includes(nextFile.type)) { setError("Choose a PNG, JPG, or WebP screenshot."); return; }
    if (nextFile.size > MAX_FILE_SIZE) { setError("This screenshot is larger than 8 MB. Choose a smaller image."); return; }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(nextFile);
    const localUrl = URL.createObjectURL(nextFile);
    setPreviewUrl(localUrl);
    setBusy(true);
    try {
      const image = await readAsDataUrl(nextFile);
      const localDate = new Intl.DateTimeFormat("en-CA").format(new Date());
      const response = await aiFetch("/api/ai/import-calendar", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image, mimeType: nextFile.type, today: localDate, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      });
      const payload = await response.json();
      // The reader also reports what it saw but skipped (all-day banners,
      // untimed notes). Keep that list even on the error path so a
      // banner-only screenshot explains itself instead of just failing.
      const skipped = Array.isArray(payload.excluded)
        ? (payload.excluded as Array<{ title?: unknown; reason?: unknown }>).flatMap((entry) =>
            typeof entry?.title === "string" && entry.title.trim()
              ? [{ title: entry.title, reason: typeof entry.reason === "string" && entry.reason.trim() ? entry.reason : "Not a timed event" }]
              : [])
        : [];
      setExcluded(skipped);
      if (!response.ok) throw new Error(payload.error || "Calendar analysis failed.");
      const extracted = Array.isArray(payload.events) ? payload.events as Omit<ExtractedEvent, "id" | "selected">[] : [];
      if (!extracted.length) throw new Error("No timed events were readable. Try a sharper screenshot with the dates and times visible.");
      setItems(extracted.map((item, index) => ({ ...item, id: `import-${index}`, selected: !item.needsReview })));
      setStep("review");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Calendar analysis failed. Please try another screenshot.");
    } finally { setBusy(false); }
  }

  async function analyzeSyllabusFile(nextFile: File) {
    const lowerName = nextFile.name.toLowerCase();
    const kind = lowerName.endsWith(".pdf") || nextFile.type === "application/pdf" ? "pdf"
      : lowerName.endsWith(".docx") ? "docx" : "image";
    if (kind === "image" && !ACCEPTED_TYPES.includes(nextFile.type)) { setError("Choose a PDF, a .docx, or a PNG, JPG, or WebP photo of the syllabus."); return; }
    const sizeLimit = kind === "image" ? MAX_FILE_SIZE : 10 * 1024 * 1024;
    if (nextFile.size > sizeLimit) { setError("This file is too large. Syllabi up to 10 MB are supported."); return; }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(kind === "image" ? URL.createObjectURL(nextFile) : "");
    setFile(nextFile);
    setBusy(true);
    try {
      const data = await readAsDataUrl(nextFile);
      await analyzeSyllabus({ kind, data, mimeType: nextFile.type });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Aevia couldn’t read that file.");
    } finally { setBusy(false); }
  }

  async function analyzeSyllabusText() {
    if (pasteText.trim().length < 100) { setError("Paste the full syllabus text first — a few lines are not enough to build a course timeline."); return; }
    setFile(null);
    setBusy(true);
    try {
      await analyzeSyllabus({ kind: "text", text: pasteText });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Aevia couldn’t read that text.");
    } finally { setBusy(false); }
  }

  async function analyzeSyllabus(payload: { kind: string; data?: string; text?: string; mimeType?: string }) {
    setError("");
    setSourceKind("syllabus");
    setExcluded([]);
    setOverlapsAcknowledged(false);
    const localDate = new Intl.DateTimeFormat("en-CA").format(new Date());
    const response = await aiFetch("/api/ai/import-syllabus", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, today: localDate, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
    });
    const result = await response.json();
    const skipped = Array.isArray(result.excluded)
      ? (result.excluded as Array<{ title?: unknown; reason?: unknown }>).flatMap((entry) =>
          typeof entry?.title === "string" && entry.title.trim()
            ? [{ title: entry.title, reason: typeof entry.reason === "string" && entry.reason.trim() ? entry.reason : "Not a course item" }]
            : [])
      : [];
    setExcluded(skipped);
    if (!response.ok) throw new Error(result.error || "Syllabus analysis failed.");
    const courses = Array.isArray(result.courses) ? result.courses as CourseSyllabus[] : [];
    if (!courses.length) throw new Error("No course structure was readable in that document.");
    setSyllabusCourses(courses);
    applySyllabusCourse(courses, 0, courses[0].semesterStart ?? "", undefined, skipped);
  }

  /** Build the review items for one extracted course at one anchor.
   * Changing the semester start re-resolves every week-anchored item
   * live; selection is preserved by item key across the rebuild. */
  function applySyllabusCourse(
    courses: CourseSyllabus[],
    index: number,
    anchor: string,
    previous?: ExtractedEvent[],
    routeExcluded: Array<{ title: string; reason: string }> = excluded,
  ) {
    const course = courses[index];
    if (!course) return;
    const fallbackAnchor = (() => {
      const now = new Date();
      const day = now.getDay();
      const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((day + 6) % 7));
      return toLocalDateValue(monday);
    })();
    const effectiveAnchor = anchor || course.semesterStart || fallbackAnchor;
    setSyllabusCourseIndex(index);
    setSemesterStart(effectiveAnchor);
    const resolved = resolveSyllabusDates(course, effectiveAnchor);
    const built = buildSyllabusReviewItems(resolved);
    const previousSelection = new Map((previous ?? []).map((item) => [item.id, item.selected]));
    setItems(built.map((item) => ({
      id: item.key,
      title: item.title,
      date: item.date,
      startTime: item.startTime,
      durationMinutes: item.durationMinutes,
      kind: item.kind === "task" ? "task" as const : "meeting" as const,
      confidence: 1,
      note: item.note ?? "",
      needsReview: item.needsReview,
      selected: previousSelection.get(item.key) ?? !item.needsReview,
      allDay: item.allDay,
      allDayDate: item.allDay ? item.date : undefined,
      recurrence: item.recurrence,
      taskSpec: item.taskSpec,
      group: item.group,
    })));
    const undatedCount = course.deadlines.concat(course.exams)
      .filter((entry) => !entry.date && entry.week === null).length;
    const notices: string[] = [];
    if (courses.length > 1) notices.push(`This file holds ${courses.length} courses — import one at a time and choose the next above when you are done.`);
    if (!course.semesterStart) notices.push("No semester start was printed in the document. Week-based dates use the start date above — change it and every week date moves with it.");
    if (undatedCount) notices.push(`${undatedCount} item(s) had no readable date or week and were left out — add them from the course outline if they matter.`);
    setImportNotice(notices.join(" "));
    setExcluded([...routeExcluded, ...course.excluded]);
    const label = coursePrefix(course.course);
    const earlier = syllabusBatchIdsForCourse(events, label).filter((batchId) => batchId !== lastBatchId);
    setReplaceBatchId(earlier[0] ?? "");
    setStep("review");
  }

  function updateItem(id: string, updates: Partial<ExtractedEvent>) {
    setOverlapsAcknowledged(false);
    setItems((current) => current.map((item) => item.id === id ? { ...item, ...updates, needsReview: updates.needsReview ?? (updates.date || updates.startTime || updates.durationMinutes ? false : item.needsReview) } : item));
  }

  function removeItem(id: string) {
    setOverlapsAcknowledged(false);
    setItems((current) => current.filter((item) => item.id !== id));
  }

  function addItem() {
    setOverlapsAcknowledged(false);
    setItems((current) => [...current, {
      id: `manual-${Date.now()}`,
      title: "",
      date: current[0]?.date ?? toLocalDateValue(new Date()),
      startTime: "09:00",
      durationMinutes: 60,
      kind: "meeting" as ImportKind,
      confidence: 1,
      fieldConfidence: { title: 1, date: 1, start: 1, duration: 1 },
      note: "",
      needsReview: false,
      selected: true,
    }]);
  }

  function commitImport() {
    try {
      const ready = selectedItems.filter((item) =>
        item.title.trim() && parseLocalDateInput(item.date) && item.startTime &&
        item.durationMinutes >= 5 && item.durationMinutes <= 10080);
      if (!ready.length) { setError("Nothing valid to import. Check dates, titles, and durations."); return; }
      // Screenshot and syllabus imports are tagged as one batch so the
      // whole set can be undone as one from the success step. This is the
      // only place anything is written — the review/preview steps are
      // read-only. A confirmed syllabus re-import replaces the previous
      // batch of the same course instead of doubling it.
      const batchId = sourceKind === "screenshot" || sourceKind === "syllabus" ? createImportBatchId() : "";
      if (sourceKind === "syllabus" && replaceBatchId && replaceConfirmed && onUndoImport) {
        onUndoImport(replaceBatchId);
      }
      onImport(ready.map((item) => ({
        title: item.title.trim().slice(0, 300),
        start: new Date(`${item.date}T${item.startTime}`).toISOString(),
        durationMinutes: item.allDay ? Math.max(1440, Math.round(item.durationMinutes / 1440) * 1440) : item.durationMinutes,
        kind: item.kind,
        allDay: item.allDay,
        allDayDate: item.allDay ? item.date : undefined,
        icsUid: item.icsUid,
        availability: item.availability,
        recurrence: item.recurrence,
        taskSpec: item.taskSpec,
        origin: "user" as const,
        locked: true,
        project: sourceKind === "syllabus" ? "university" as const : "personal" as const,
        ...(batchId ? { importSource: sourceKind === "syllabus" ? SYLLABUS_IMPORT_SOURCE : ROTA_PHOTO_IMPORT_SOURCE, importBatchId: batchId } : {}),
      })));
      setLastImportSource(sourceKind === "syllabus" ? SYLLABUS_IMPORT_SOURCE : ROTA_PHOTO_IMPORT_SOURCE);
      setLastBatchId(batchId);
      setImportedCount(ready.length);
      setImportUndone(false);
      setStep("success");
    } catch {
      setError("Import failed. Check the selected dates and times, then try again.");
    }
  }

  const range = selectedItems.length ? selectedItems.map((item) => item.date).sort() : [];
  const stepTitle = step === "upload" ? "Import your calendar" : step === "review" ? "Review imported items" : step === "preview" ? "Calendar preview" : "Calendar updated";

  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="calendar-import-title" className="flex max-h-[94vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] shadow-2xl">
      <header className="flex items-center justify-between border-b border-[var(--border)] px-5 py-4 sm:px-6">
        <div><div className="wordmark text-[10px] text-gold">CALENDAR IMPORT</div><h2 id="calendar-import-title" className="display mt-1 text-xl text-fg">{stepTitle}</h2></div>
        <button className="btn h-9 w-9 p-0" onClick={close} aria-label="Close import"><X size={15} /></button>
      </header>

      <div className="flex items-center gap-2 border-b border-[var(--border)] px-5 py-3 sm:px-6">
        {["upload", "review", "preview"].map((name, index) => {
          const current = ["upload", "review", "preview", "success"].indexOf(step);
          return <div key={name} className="flex flex-1 items-center gap-2">
            <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[10px] ${current > index ? "border-gold bg-gold text-black" : current === index ? "border-gold text-gold" : "border-[var(--border)] text-fg-subtle"}`}>{current > index ? <Check size={12} /> : index + 1}</span>
            <span className={`hidden text-[11px] sm:inline ${current === index ? "text-fg" : "text-fg-subtle"}`}>{name === "upload" ? "Upload" : name === "review" ? "Review" : "Preview"}</span>
            {index < 2 && <span className="h-px flex-1 bg-[var(--border)]" />}
          </div>;
        })}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
        {step === "upload" && <div className="mx-auto max-w-xl text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl border border-[var(--gold)]/25 bg-[var(--gold)]/10 text-gold"><CalendarDays size={22} /></div>
          <p className="mt-4 text-sm text-fg">Import a calendar</p>
          <p className="mx-auto mt-1 max-w-md text-xs leading-5 text-fg-muted">Upload a calendar screenshot or .ics file. Choose which dates to import from .ics files, then review events and overlaps before adding them.</p>
          <AiDisclosure storageKey="aevia-ai-screenshot-disclosure-dismissed" className="mx-auto mt-4 max-w-md text-left">Calendar <strong className="font-medium text-fg">screenshots</strong> are sent to <strong className="font-medium text-fg">OpenAI</strong>, our AI provider, to read the events. Only upload screenshots you are comfortable sharing, and review extracted events before adding them.{" "}</AiDisclosure>
          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-4 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="text-xs text-fg">Import date range</p><p className="mt-1 text-[10px] text-fg-subtle">Applies to .ics files, including repeating events</p></div>
              <div className="flex flex-wrap gap-1.5">{[{ label: "1 week", value: 7 }, { label: "2 weeks", value: 14 }, { label: "3 weeks", value: 21 }, { label: "1 month", value: "month" as const }].map((preset) => <button type="button" key={preset.label} className={`btn h-7 px-2.5 text-[10px] ${rangePreset === String(preset.value) ? "border-gold text-gold" : ""}`} onClick={() => chooseRange(preset.value)}>{preset.label}</button>)}</div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="text-[10px] text-fg-subtle">From<input type="date" value={rangeStart} onChange={(event) => updateRangeStart(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold" /></label>
              <label className="text-[10px] text-fg-subtle">Through<input type="date" value={rangeEnd} min={rangeStart} onChange={(event) => updateRangeEnd(event.target.value)} className="mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold" /></label>
            </div>
          </div>
          {/* Local blob preview; next/image cannot optimize object URLs. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {previewUrl && <img src={previewUrl} alt="Selected calendar screenshot" className="mx-auto mt-5 max-h-40 max-w-full rounded-lg border border-[var(--border)] object-contain" />}
          <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-4 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><p className="text-xs text-fg">Import a syllabus</p><p className="mt-1 text-[10px] leading-4 text-fg-subtle">Aevia reads the whole course outline — class times, weekly topics, deadlines and exams — and builds the semester timeline. Imports are not metered against your AI allowance within a generous fair-use limit.</p></div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" className="btn btn-gold h-9 px-4" onClick={() => syllabusInputRef.current?.click()}><FileText size={13} />Choose syllabus (PDF, .docx or photo)</button>
            </div>
            <label className="mt-3 block text-[10px] text-fg-subtle">…or paste the syllabus text
              <textarea value={pasteText} onChange={(event) => setPasteText(event.target.value)} rows={4} placeholder="Paste the course outline here — weeks, deadlines, class times…" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-xs leading-5 text-fg outline-none focus:border-gold" />
            </label>
            <button type="button" className="btn mt-2 h-8 px-3 text-[11px]" disabled={busy || pasteText.trim().length < 100} onClick={() => void analyzeSyllabusText()}>Read pasted syllabus</button>
            <p className="mt-3 text-[10px] leading-4 text-fg-subtle">Syllabus files and text are sent to <strong className="font-medium text-fg">OpenAI</strong>, our AI provider, to extract the course structure. Scanned PDFs have no text layer — upload photos of the pages instead. You review everything before anything is added.</p>
          </div>
          <input ref={syllabusInputRef} type="file" className="hidden" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/png,image/jpeg,image/webp" onChange={(e) => { const picked = e.target.files?.[0]; if (picked) void analyzeSyllabusFile(picked); e.currentTarget.value = ""; }} />
          <div onDragEnter={(e) => { e.preventDefault(); setDragging(true); }} onDragOver={(e) => e.preventDefault()} onDragLeave={() => setDragging(false)} onDrop={(e) => { e.preventDefault(); setDragging(false); const dropped = e.dataTransfer.files[0]; if (dropped) handleFile(dropped); }} className={`mt-5 flex min-h-44 w-full flex-col items-center justify-center rounded-xl border border-dashed px-5 transition ${dragging ? "border-gold bg-[var(--gold)]/10" : "border-[var(--border-strong)] bg-[var(--surface-2)]/40"}`}>
            {busy ? <><LoaderCircle size={25} className="animate-spin text-gold" /><span className="mt-3 text-sm text-fg">{sourceKind === "syllabus" ? "Reading your syllabus" : file?.name.toLowerCase().endsWith(".ics") ? "Reading calendar events" : "Finding events and times"}</span><span className="mt-1 text-xs text-fg-muted">This may take a few seconds…</span></> : <><ImagePlus size={24} className="text-gold" /><span className="mt-3 text-sm text-fg">Drop a screenshot or .ics file here</span><span className="mt-1 text-xs text-fg-muted">or choose a file from your device</span><span className="mt-4 flex flex-wrap justify-center gap-2"><button type="button" className="btn btn-gold h-9 px-4" onClick={() => inputRef.current?.click()}><Upload size={13} />Choose screenshot</button><button type="button" className="btn h-9 px-4" onClick={() => icsInputRef.current?.click()}><FileText size={13} />Choose .ics file</button></span><span className="mt-3 text-[10px] text-fg-subtle">PNG, JPG, WebP, or ICS · Up to 8 MB</span></>}
          </div>
          <input ref={inputRef} type="file" className="hidden" accept="image/png,image/jpeg,image/webp" onChange={(e) => { const picked = e.target.files?.[0]; if (picked) handleFile(picked); e.currentTarget.value = ""; }} />
          <input ref={icsInputRef} type="file" className="hidden" accept=".ics,text/calendar" onChange={(e) => { const picked = e.target.files?.[0]; if (picked) handleFile(picked); e.currentTarget.value = ""; }} />
          {error && <p role="alert" className="mt-4 rounded-lg border border-red-400/20 bg-red-400/5 px-3 py-2 text-left text-xs text-red-300">{error}</p>}
          {excluded.length > 0 && <div className="text-left"><ExcludedList items={excluded} /></div>}
        </div>}

        {step === "review" && <div>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-fg-muted">{file?.name.toLowerCase().endsWith(".ics") ? <FileText size={14} className="text-gold" /> : <FileImage size={14} className="text-gold" />}{file?.name}<span>·</span>{items.length} items found</div>
            <button className="btn h-8 px-3 text-[11px]" onClick={() => { setStep("upload"); setError(""); }}>Choose another file</button>
          </div>
          {sourceKind === "syllabus" && syllabusCourses.length > 0 && <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-3">
            <div className="flex flex-wrap items-end gap-3">
              {syllabusCourses.length > 1 && <label className="text-[10px] text-fg-subtle">Course<select value={syllabusCourseIndex} onChange={(event) => applySyllabusCourse(syllabusCourses, Number(event.target.value), semesterStart, items)} className="mt-1 h-9 w-full min-w-44 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold">{syllabusCourses.map((course, index) => <option key={index} value={index}>{coursePrefix(course.course)}</option>)}</select></label>}
              <label className="text-[10px] text-fg-subtle">Semester starts<input type="date" value={semesterStart} onChange={(event) => { if (event.target.value) applySyllabusCourse(syllabusCourses, syllabusCourseIndex, event.target.value, items); }} className="mt-1 h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold" /></label>
              <p className="max-w-56 text-[10px] leading-4 text-fg-subtle">Week-based dates hang off this start date. Sessions run as weekly events; deadlines, exams and weekly topics become tasks.</p>
            </div>
            {replaceBatchId && onUndoImport && <label className="mt-3 flex cursor-pointer items-start gap-2 text-[11px] leading-4 text-fg-muted"><input type="checkbox" className="mt-0.5 accent-[var(--gold)]" checked={replaceBatchId !== "" && replaceConfirmed} onChange={(event) => setReplaceConfirmed(event.target.checked)} />Replace your earlier import of this course (removes the previous set when this one is imported)</label>}
          </div>}
          <div className="mb-3 flex items-center justify-between text-[11px] text-fg-subtle"><span>Confirm dates, times, and event types</span><button className="text-gold hover:underline" onClick={() => { setOverlapsAcknowledged(false); setItems((current) => current.map((item) => ({ ...item, selected: !current.every((row) => row.selected) }))); }}>{items.every((item) => item.selected) ? "Deselect all" : "Select all"}</button></div>
          {sourceKind === "screenshot" && items.length > 0 && <div className="mb-4"><ImportWeekOverlay candidates={items} existing={events} /></div>}
          {importNotice && <p role="status" className="mb-3 rounded-lg border border-[var(--border)] bg-[var(--surface-2)]/45 px-3 py-2 text-[11px] leading-4 text-fg-muted">{importNotice}</p>}
          {error && <p role="alert" className="mb-3 rounded-lg border border-red-400/20 bg-red-400/5 px-3 py-2 text-[11px] text-red-300">{error}</p>}
          {overlapCount > 0 && <p className="mb-3 rounded-lg border border-amber-300/25 bg-amber-300/5 px-3 py-2 text-[11px] leading-4 text-amber-100">Aevia flagged {overlapCount} overlapping pair{overlapCount === 1 ? "" : "s"}. Review the shared times below before importing.</p>}
          <div className="space-y-2">
            {items.map((item) => <div key={item.id} className={`rounded-xl border p-3 transition ${item.selected ? "border-[var(--border)] bg-[var(--surface-2)]/45" : "border-[var(--border)]/50 opacity-55"}`}>
              <div className="flex items-start gap-3">
                <input type="checkbox" className="mt-2 accent-[var(--gold)]" checked={item.selected} onChange={(e) => updateItem(item.id, { selected: e.target.checked })} aria-label={`Import ${item.title}`} />
                {item.group && <span className="mt-1.5 shrink-0 rounded-full border border-[var(--border)] px-2 py-0.5 text-[9px] uppercase tracking-wide text-fg-muted">{item.group === "session" ? "Session" : item.group === "deadline" ? "Deadline" : item.group === "exam" ? "Exam" : "Week topic"}</span>}
                <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-[minmax(130px,1.3fr)_minmax(125px,1fr)_100px_110px_110px]">
                  <label className="min-w-0 text-[10px] text-fg-subtle">Title<input value={item.title} onChange={(e) => updateItem(item.id, { title: e.target.value })} className={`mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold ${lowConfidence(item, "title") ? "ring-1 ring-[var(--gold)]" : ""}`} />{lowConfidence(item, "title") && <span className="mt-1 block text-[9px] text-gold">Low confidence — check the title</span>}</label>
                  <label className="text-[10px] text-fg-subtle">Date<input type="date" value={item.date} onChange={(e) => updateItem(item.id, { date: e.target.value })} className={`mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold ${lowConfidence(item, "date") ? "ring-1 ring-[var(--gold)]" : ""}`} />{lowConfidence(item, "date") && <span className="mt-1 block text-[9px] text-gold">Low confidence — check the date</span>}</label>
                  <label className="text-[10px] text-fg-subtle">{item.allDay ? "Start · all day" : "Start"}<input type="time" disabled={item.allDay} value={item.startTime} onChange={(e) => updateItem(item.id, { startTime: e.target.value })} className={`mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold disabled:opacity-60 ${lowConfidence(item, "start") ? "ring-1 ring-[var(--gold)]" : ""}`} />{lowConfidence(item, "start") && <span className="mt-1 block text-[9px] text-gold">Low confidence — check the start time</span>}</label>
                  <label className="text-[10px] text-fg-subtle">Duration (min)<input type="number" min={5} max={10080} step={5} disabled={item.allDay} value={item.durationMinutes || ""} onChange={(e) => updateItem(item.id, { durationMinutes: Number(e.target.value) })} className={`mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold disabled:opacity-60 ${lowConfidence(item, "duration") ? "ring-1 ring-[var(--gold)]" : ""}`} />{lowConfidence(item, "duration") && <span className="mt-1 block text-[9px] text-gold">Low confidence — check the duration</span>}</label>
                  <label className="text-[10px] text-fg-subtle">Type<select value={item.kind} onChange={(e) => updateItem(item.id, { kind: e.target.value as ImportKind })} className="mt-1 h-9 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-xs text-fg outline-none focus:border-gold">{Object.entries(KIND_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                </div>
                {sourceKind === "screenshot" && <button type="button" className="btn mt-1 h-8 w-8 shrink-0 p-0" onClick={() => removeItem(item.id)} aria-label={`Remove ${item.title || "this event"} from the import`}><Trash2 size={13} /></button>}
              </div>
              {item.note && <p className="ml-7 mt-2 text-[10px] leading-4 text-fg-subtle">Reader note: {item.note}</p>}
              {item.alreadyImported && <p className="ml-7 mt-2 text-[10px] text-fg-subtle">Already imported — deselected to avoid a duplicate. Select it only if you want a second copy.</p>}
              {item.selected && item.needsReview && <div className="ml-7 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2">
                <p className="text-[10px] leading-4 text-amber-100">{item.durationMinutes >= 240 ? "Long block: confirm this is inside the timed grid, not an all-day banner." : "Check this event’s title and time; the screenshot reader is uncertain."}</p>
                <button type="button" className="btn h-7 shrink-0 px-2 text-[10px]" onClick={() => updateItem(item.id, { needsReview: false })}>Confirm event</button>
              </div>}
              {item.selected && overlaps.has(item.id) && <ul className="ml-7 mt-2 space-y-1 rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2">{overlaps.get(item.id)?.map((overlap) => <li key={overlap.key} className="text-[10px] leading-4 text-amber-100">{formatOverlapTime(overlap.start)}–{formatOverlapTime(overlap.end)} overlaps {overlap.title} {overlap.source === "existing" ? "already on your calendar" : "in this import"}.</li>)}</ul>}
            </div>)}
          </div>
          {sourceKind === "screenshot" && <button type="button" className="btn mt-3 h-8 px-3 text-[11px]" onClick={addItem}><Plus size={12} />Add an event the reader missed</button>}
          {excluded.length > 0 && <ExcludedList items={excluded} />}
          <p className="mt-4 flex items-center gap-2 text-[10px] leading-4 text-fg-subtle"><Sparkles size={12} className="shrink-0 text-gold" />Check the extracted items before importing. Nothing is added until you confirm on the next step.</p>
        </div>}

        {step === "preview" && <div className="mx-auto max-w-2xl">
          <div className="mb-4 grid grid-cols-3 gap-2">
            <SummaryCard label="Selected" value={String(selectedItems.length)} />
            <SummaryCard label="Meetings" value={String(selectedItems.filter((item) => item.kind === "meeting").length)} />
            <SummaryCard label="Scheduled tasks" value={String(selectedItems.filter((item) => item.kind === "task").length)} />
          </div>
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-4">
            <div className="mb-3 flex items-center justify-between"><span className="text-xs text-fg">Review these calendar blocks</span><span className="text-[10px] text-fg-subtle">{range.length ? `${formatDate(range[0])} – ${formatDate(range[range.length - 1])}` : "No dates selected"}</span></div>
            <div className="max-h-[38vh] space-y-2 overflow-y-auto">
              {selectedItems.sort((a, b) => `${a.date}T${a.startTime}`.localeCompare(`${b.date}T${b.startTime}`)).map((item) => <div key={item.id} className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                <span className="h-8 w-1 rounded-full bg-gold" />
                <div className="min-w-0 flex-1"><p className="truncate text-xs text-fg">{item.title}</p><p className="mt-1 text-[10px] text-fg-subtle">{formatDate(item.date)} · {item.allDay ? "All day" : formatTime(item.startTime) + " · " + item.durationMinutes + " min"}</p></div>
                <span className="rounded-full border border-[var(--border)] px-2 py-1 text-[9px] text-fg-muted">{KIND_LABELS[item.kind]}</span>
              </div>)}
            </div>
          </div>
          {missingDetails && <p className="mt-3 rounded-lg border border-red-300/20 bg-red-300/5 px-3 py-2 text-xs text-red-200">Some selected items still need a start time and duration. Go back to review them.</p>}
          {needsReview && <p className="mt-3 rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100">Confirm each flagged event on the review step before importing.</p>}
          {overlapCount > 0 && <p className="mt-3 rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2 text-xs text-amber-100">Aevia found {overlapCount} overlapping pair{overlapCount === 1 ? "" : "s"} between imported items and calendar blocks.</p>}
          {overlapCount > 0 && <label className="mt-3 flex cursor-pointer items-start gap-2 rounded-lg border border-amber-300/20 bg-amber-300/5 px-3 py-2.5 text-xs leading-5 text-amber-100"><input type="checkbox" className="mt-1 accent-[var(--gold)]" checked={overlapsAcknowledged} onChange={(event) => setOverlapsAcknowledged(event.target.checked)} />I reviewed {overlapCount} flagged overlap{overlapCount === 1 ? "" : "s"} and want to keep these imported times.</label>}
          {selectedItems.length === 0 && <p className="mt-3 text-xs text-fg-muted">No items selected. Go back and select at least one.</p>}
        </div>}

        {step === "success" && <div className="mx-auto max-w-md py-10 text-center"><span className="mx-auto grid h-14 w-14 place-items-center rounded-full border border-emerald-400/40 bg-emerald-400/10 text-emerald-300"><Check size={25} /></span><h3 className="display mt-5 text-2xl text-fg">Your calendar has been updated</h3><p className="mt-2 text-sm text-fg-muted">{selectedItems.filter((item) => item.startTime && item.durationMinutes >= 5).length} calendar items added, including {selectedItems.filter((item) => item.kind === "task" && item.startTime && item.durationMinutes >= 5).length} tasks in your task list.</p>
          {lastBatchId && !importUndone && <div className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 px-4 py-3">
            <p className="text-[11px] leading-4 text-fg-muted">Added as one batch from {lastImportSource}. Wrong file? Remove the whole set at once — this cannot be undone.</p>
            {onUndoImport && <button type="button" className="btn mt-3 h-9 px-4 text-[11px]" onClick={() => { onUndoImport(lastBatchId); setImportUndone(true); }}><Undo2 size={13} />Undo this import ({importedCount} item{importedCount === 1 ? "" : "s"})</button>}
          </div>}
          {lastBatchId && importUndone && <p role="status" className="mt-5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 px-4 py-3 text-[11px] leading-4 text-fg-muted">Import undone — the {importedCount} item{importedCount === 1 ? "" : "s"} from this batch were removed from your calendar.</p>}
        </div>}
      </div>

      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] px-5 py-4 sm:px-6">
        <button className="btn h-9 px-3" onClick={step === "upload" || step === "success" ? close : () => setStep(step === "review" ? "upload" : "review")}>{step === "upload" || step === "success" ? "Close" : <><ChevronLeft size={13} />Back</>}</button>
        {step === "review" && <button className="btn btn-gold h-9 px-4" disabled={!selectedItems.length || needsReview} onClick={() => setStep("preview")}>Continue to preview<ChevronRight size={13} /></button>}
        {step === "preview" && <button className="btn btn-gold h-9 px-4" disabled={selectedItems.length === 0 || missingDetails || needsReview || (overlapCount > 0 && !overlapsAcknowledged)} onClick={commitImport}>Import {selectedItems.length} item{selectedItems.length === 1 ? "" : "s"}</button>}
      </footer>
    </section>
  </div>;
}

function SummaryCard({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-3 text-center"><p className="text-lg text-fg">{value}</p><p className="mt-0.5 text-[10px] text-fg-subtle">{label}</p></div>; }
function lowConfidence(item: ExtractedEvent, field: keyof FieldConfidence) {
  const value = item.fieldConfidence?.[field];
  return typeof value === "number" && value < LOW_CONFIDENCE_THRESHOLD;
}
function ExcludedList({ items }: { items: Array<{ title: string; reason: string }> }) {
  return <div className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-3">
    <p className="text-[11px] text-fg">Skipped items ({items.length})</p>
    <p className="mt-0.5 text-[10px] leading-4 text-fg-subtle">Seen in the source but not imported. Nothing below was added.</p>
    <ul className="mt-2 space-y-1">{items.map((entry, index) => <li key={`${entry.title}-${index}`} className="text-[10px] leading-4 text-fg-muted">{entry.title} <span className="text-fg-subtle">— {entry.reason}</span></li>)}</ul>
  </div>;
}
function toLocalDateValue(date: Date) { return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function parseLocalDateInput(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return toLocalDateValue(date) === value ? date : null;
}
function formatDate(value: string) { return new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }); }
function formatTime(value: string) { return value ? new Date(`2000-01-01T${value}`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Time missing"; }
function formatOverlapTime(value: number) { return new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }); }
function readAsDataUrl(file: File) { return new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onerror = () => reject(new Error("Could not read that image file.")); reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Could not read that image file.")); reader.readAsDataURL(file); }); }
