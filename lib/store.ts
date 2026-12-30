"use client";

import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { addDays } from "date-fns";
import type { AssistantMessage, CalendarEvent, Commitment, FocusArtifactStyle, InboxItem, PlannerPreferences, Task } from "./types";
import { weekStart } from "./time";
import {
  commitmentOccurrencesToWithdraw,
  deterministicSpawnId,
  nextCommitmentOccurrence,
  nextRecurrenceDeadline,
  normalizeRecurrence,
  planScheduleAt,
  sanitizeAssistantContent,
  sanitizeCommitmentInput,
  sanitizeEventInput,
  sanitizeInboxTitle,
  sanitizeLoadedWorkspaceLists,
  sanitizeTaskInput,
  sanitizeThoughtText,
  type ScheduleAtPlan,
} from "./task-sanitize";
import { decodeScopedStoreValue, encodeScopedStoreValue } from "./account-scope";
import { mergeGoogleTombstones, removedGoogleEventIds } from "./calendar-sync";
import { expandCalendarEventOccurrences } from "./calendar-conflicts";
import { buildPlan, findLunchStart, MAX_FOCUS_BLOCK_MINUTES, planningWeekStart } from "./planner";
import { DEFAULT_PLANNER_PREFERENCES } from "./preferences";
import {
  applyAdjustmentToPreferences,
  type PlannerNote,
  type WeeklyReviewRecord,
} from "./weekly-review";
import { calendarEventInterval, findCalendarOverlaps, isBlockingCalendarEvent, type CalendarOverlap } from "./calendar-conflicts";
import type { DayRecoveryProposal } from "./recovery";
import {
  completeFocusSession,
  endFocusSession,
  logFocusTimeToTasks,
  pauseFocusSession,
  remainingMilliseconds,
  resumeFocusSession,
  recordFocusSession,
  type CapturedDistraction,
  type FocusSession,
  type FocusSessionKind,
} from "./focus-time";

export type RecoveryChange = {
  reason: string;
  targetDate: string;
  unavailableEvent?: Omit<CalendarEvent, "id">;
  updatedEvent?: Pick<CalendarEvent, "id" | "start" | "durationMinutes">;
};

export type TodayBackground = "mountains" | "cafe" | "library" | "rain";

let activeStorageUserId = "";
let allowUnscopedStorage = false;
let corruptStoreQuarantined = false;

/** True when the persisted local store was unreadable and quarantined on
 * this load, so sync must not overwrite the cloud with an empty state. */
export function hasQuarantinedCorruptStore() {
  return corruptStoreQuarantined;
}

export function getStoreAccountScope() {
  return activeStorageUserId;
}

const accountScopedStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === "undefined" || !activeStorageUserId) return null;
    const scopedKey = `${name}:${activeStorageUserId}`;
    const read = decodeScopedStoreValue(window.localStorage.getItem(scopedKey), activeStorageUserId);
    if (read.status === "ok") return read.value;
    if (read.status === "wrong-owner") {
      // Another account's state landed under this key (cross-tab switch).
      // Never hydrate from it; leave it untouched for its owner.
      return null;
    }
    if (read.status === "corrupt") {
      // Quarantine instead of silently wiping: the cloud copy (or the
      // quarantined bytes) is the recovery path, and CloudSyncProvider
      // refuses to save an empty workspace over it.
      try {
        const raw = window.localStorage.getItem(scopedKey);
        if (raw) window.localStorage.setItem(`${scopedKey}:corrupt:${Date.now()}`, raw);
        window.localStorage.removeItem(scopedKey);
      } catch { /* storage unavailable */ }
      corruptStoreQuarantined = true;
      return null;
    }
    if (!allowUnscopedStorage) return null;
    const legacy = decodeScopedStoreValue(window.localStorage.getItem(name), activeStorageUserId);
    return legacy.status === "ok" ? legacy.value : null;
  },
  setItem: (name, value) => {
    if (typeof window === "undefined" || !activeStorageUserId) return;
    window.localStorage.setItem(`${name}:${activeStorageUserId}`, encodeScopedStoreValue(activeStorageUserId, value));
    if (allowUnscopedStorage) window.localStorage.removeItem(name);
  },
  removeItem: (name) => {
    if (typeof window === "undefined" || !activeStorageUserId) return;
    window.localStorage.removeItem(`${name}:${activeStorageUserId}`);
    if (allowUnscopedStorage) window.localStorage.removeItem(name);
  },
};

export function setStoreAccountScope(userId: string, allowLegacyData: boolean) {
  activeStorageUserId = userId;
  allowUnscopedStorage = allowLegacyData;
}

export function preserveLegacyStoreForAccount(userId: string) {
  if (typeof window === "undefined") return;
  const legacy = window.localStorage.getItem("aevia-plan-store");
  if (!legacy) return;
  const accountKey = `aevia-plan-store:${userId}`;
  if (!window.localStorage.getItem(accountKey)) window.localStorage.setItem(accountKey, legacy);
  else window.localStorage.setItem(`aevia-plan-store:legacy-backup:${userId}:${Date.now()}`, legacy);
  window.localStorage.removeItem("aevia-plan-store");
}

export function hasLegacyStoreData() {
  return typeof window !== "undefined" && window.localStorage.getItem("aevia-plan-store") !== null;
}

export function hasScopedStoreData(userId: string) {
  if (typeof window === "undefined") return false;
  return decodeScopedStoreValue(window.localStorage.getItem(`aevia-plan-store:${userId}`), userId).status === "ok";
}

type State = {
  tasks: Task[];
  events: CalendarEvent[];
  commitments: Commitment[];
  plannerPreferences: PlannerPreferences;
  onboardingCompleted: boolean;
  firstPlan: { status: "pending" | "dismissed" | "done"; step: number; capacitySet: boolean };
  setFirstPlan: (patch: Partial<State["firstPlan"]>) => void;
  selectedPlan: "free"|"student"|"plus";
  completeOnboarding: (plan:"free"|"student"|"plus")=>void;
  todayBackground: TodayBackground;
  setTodayBackground: (scene: TodayBackground) => void;
  focusSession: FocusSession | null;
  focusHistory: FocusSession[];
  focusArtifact: FocusArtifactStyle;
  setFocusArtifact: (style: FocusArtifactStyle) => void;
  focusModeOpen: boolean;
  setFocusModeOpen: (open: boolean) => void;
  /** Google event ids deleted locally, pending tombstone sync (persisted). */
  deletedGoogleEventIds: string[];
  clearDeletedGoogleEventIds: (confirmedIds: string[]) => void;
  capturedDistractions: CapturedDistraction[];
  /** Weekly reviews keyed by weekStart (local Monday, YYYY-MM-DD). The
   * stored record IS the cache: a generated week is never regenerated. */
  weeklyReviews: Record<string, WeeklyReviewRecord>;
  saveWeeklyReview: (record: WeeklyReviewRecord) => void;
  decideWeeklyReviewAdjustment: (weekStart: string, decision: "approved" | "dismissed") => void;
  dismissWeeklyReviewCard: (weekStart: string) => void;
  /** Accepted note-type review adjustments; fed to the planner prompt. */
  plannerNotes: PlannerNote[];
  inboxItems: InboxItem[];
  assistantMessages: AssistantMessage[];
  appendAssistantMessage: (message: Pick<AssistantMessage, "role" | "content">) => void;
  clearAssistantMessages: () => void;
  startFocusSession: (taskId: string | undefined, durationMinutes: number, kind?: FocusSessionKind) => boolean;
  pauseFocus: () => void;
  resumeFocus: () => void;
  completeFocus: () => void;
  finishFocus: () => void;
  endFocus: () => void;
  captureDistraction: (text: string, category?: CapturedDistraction["category"]) => string;
  updateDistractionStatus: (id: string, status: CapturedDistraction["status"]) => void;
  convertDistractionToTask: (id: string, title: string) => string | undefined;
  recoveryUndoEvents: CalendarEvent[] | null;
  previewDayRecovery: (change: RecoveryChange) => DayRecoveryProposal | null;
  applyDayRecovery: (proposal: DayRecoveryProposal) => void;
  undoDayRecovery: () => boolean;
  createTask: (
    t: Omit<Task, "id">,
    options?: { autoSchedule?: boolean }
  ) => string;
  scheduleTaskBeforeDeadline: (taskId: string) => void;
  scheduleUnscheduledTask: (taskId: string) => { scheduled: boolean; scheduledMinutes: number; unscheduledMinutes: number; lateMinutes: number; placedBlocks: Array<{ id: string; start: string; durationMinutes: number }> };
  createTaskWithOutcome: (t: Omit<Task, "id">, options?: { autoSchedule?: boolean }) => TaskOutcome;
  undoPlacement: (eventIds: string[]) => void;
  createEvent: (e: Omit<CalendarEvent, "id">) => { created: boolean; movedTask: boolean; eventId?: string; message?: string };
  previewConflictReplan: (eventId: string, occurrenceStart?: string) => ConflictReplanProposal | null;
  applyConflictReplan: (proposal: ConflictReplanProposal) => boolean;
  addEvents: (events: Array<Omit<CalendarEvent, "id">>) => string[];
  setEventKind: (eventId: string, kind: CalendarEvent["kind"]) => void;
  syncUnlinkedTaskEvents: () => void;
  updateEvent: (
    eventId: string,
    updates: Pick<CalendarEvent, "title" | "start" | "durationMinutes" | "kind" | "project" | "colorIndex">
  ) => { updated: boolean; movedTask: boolean; message?: string };
  scheduleTaskAt: (taskId: string, start: string) => ScheduleAtOutcome;
  toggleComplete: (id: string) => void;
  markEventPromptAsked: (eventId: string, prompt: "focus" | "completion") => void;
  respondToEventPrompt: (eventId: string, prompt: "focus" | "completion", response: "started" | "skipped" | "expired" | "done" | "not_done") => void;
  updateTask: (id: string, updates: Partial<Omit<Task, "id">>) => TaskEditOutcome;
  updateTaskDeadline: (id: string, deadline?: string) => TaskEditOutcome;
  /** Removes the task and its blocks; returns a snapshot for Undo. */
  removeTask: (id: string) => RemovedTaskSnapshot | null;
  restoreTask: (snapshot: RemovedTaskSnapshot) => boolean;
  scheduleTask: (taskId: string, dayIndex: number, startMinutes: number, baseWeekMs?: number) => string | undefined;
  moveEvent: (eventId: string, dayIndex: number, startMinutes: number, baseWeekMs?: number) => void;
  unschedule: (eventId: string) => void;
  deleteEvents: (eventIds: string[]) => void;
  setEventsCancelled: (eventIds: string[], cancelled: boolean) => void;
  applySuggestion: (
    taskId: string,
    dayIndex: number,
    startMinutes: number,
    durationMinutes: number
  ) => void;
  planWeek: (baseWeekMs?: number) => { scheduledTaskCount: number; scheduledMinutes: number; unscheduled: string[]; unscheduledMinutesByTask: Record<string, number>; late: string[]; lateMinutesByTask: Record<string, number> };
  applyPlanPreview: (baseWeekMs: number, blocks: Array<{ taskId: string; start: string; durationMinutes: number }>) => boolean;
  updatePlannerPreferences: (preferences: PlannerPreferences) => void;
  /** noFitDays: ISO dates where no lunch fits — surface, never hide. */
  ensureLunchEvents: (baseWeekMs?: number) => { added: boolean; noFitDays: string[] };
  createCommitment: (c: Omit<Commitment, "id">) => string;
  updateCommitment: (id: string, updates: Partial<Omit<Commitment, "id">>) => void;
  removeCommitment: (id: string) => void;
  /** Materialise the next due occurrence of every commitment as a task. Idempotent. */
  ensureCommitmentTasks: () => number;
  createInboxItem: (item: Omit<InboxItem, "id">) => string;
  updateInboxItem: (id: string, updates: Partial<Pick<InboxItem, "title" | "snippet" | "status">>) => void;
  removeInboxItem: (id: string) => void;
  clearPlan: () => void;
};

export type TaskOutcome = {
  taskId: string;
  placedBlocks: Array<{ id: string; start: string; durationMinutes: number }>;
  scheduledMinutes: number;
  unscheduledMinutes: number;
  reason?: "no-slot" | "outside-capacity" | "deadline-passed";
};
export type ScheduleAtOutcome = ScheduleAtPlan & {
  eventId?: string;
  /** Minutes auto-scheduled elsewhere for the part that did not fit at the requested time. */
  remainderScheduledMinutes: number;
};
export type TaskEditOutcome = {
  updated: boolean;
  replanned: boolean;
  removedBlockIds: string[];
  scheduledMinutes: number;
  unscheduledMinutes: number;
};
export type RemovedTaskSnapshot = { task: Task; events: CalendarEvent[] };
export type ConflictReplanProposal = {
  overlaps: CalendarEvent[];
  details: CalendarOverlap[];
  conflicts: CalendarEvent[];
  displaced: CalendarEvent[];
  replacements: Array<Omit<CalendarEvent, "id">>;
  unscheduledTaskTitles: string[];
};

function makeIsoAt(dayIndex: number, minutes: number, baseWeek = weekStart()): string {
  const d = addDays(baseWeek, dayIndex);
  d.setHours(0, 0, 0, 0);
  d.setMinutes(minutes);
  return d.toISOString();
}

function mergeAdjacentTaskBlocks(events: CalendarEvent[], changedEventId: string): CalendarEvent[] {
  const originalIndex = events.findIndex((event) => event.id === changedEventId);
  const changed = events[originalIndex];
  if (!changed || changed.kind !== "task" || !changed.taskId || changed.cancelled) return events;

  let merged = { ...changed };
  let mergedStart = new Date(merged.start).getTime();
  let mergedEnd = mergedStart + merged.durationMinutes * 60_000;
  const mergedIds = new Set([changedEventId]);
  let foundNeighbor = true;

  while (foundNeighbor) {
    foundNeighbor = false;
    const neighbor = events.find((event) => {
      if (mergedIds.has(event.id) || event.kind !== "task" || event.taskId !== changed.taskId || event.cancelled) return false;
      const eventStart = new Date(event.start).getTime();
      const eventEnd = eventStart + event.durationMinutes * 60_000;
      return new Date(eventStart).toDateString() === new Date(mergedStart).toDateString() && eventStart <= mergedEnd && eventEnd >= mergedStart;
    });
    if (!neighbor) continue;

    const neighborStart = new Date(neighbor.start).getTime();
    const neighborEnd = neighborStart + neighbor.durationMinutes * 60_000;
    mergedStart = Math.min(mergedStart, neighborStart);
    mergedEnd = Math.max(mergedEnd, neighborEnd);
    mergedIds.add(neighbor.id);
    merged = {
      ...merged,
      start: new Date(mergedStart).toISOString(),
      durationMinutes: Math.round((mergedEnd - mergedStart) / 60_000),
      focusPromptAskedAt: merged.focusPromptAskedAt ?? neighbor.focusPromptAskedAt,
      focusPromptResponse: merged.focusPromptResponse ?? neighbor.focusPromptResponse,
      completionPromptAskedAt: merged.completionPromptAskedAt ?? neighbor.completionPromptAskedAt,
      completionPromptResponse: merged.completionPromptResponse ?? neighbor.completionPromptResponse,
    };
    foundNeighbor = true;
  }

  if (mergedIds.size === 1) return events;
  return events.flatMap((event, index) => index === originalIndex ? [merged] : mergedIds.has(event.id) ? [] : [event]);
}

function newUuid() {
  return globalThis.crypto?.randomUUID?.() ?? `00000000-0000-4000-8000-${Date.now().toString(16).padStart(12, "0").slice(-12)}`;
}

function nextEntityId(_prefix: "t" | "e" | "c", usedIds: Set<string>) {
  let id = newUuid();
  while (usedIds.has(id)) id = newUuid();
  usedIds.add(id);
  return id;
}

function repairDuplicateIds<T extends { id: string }>(
  items: T[],
  prefix: "t" | "e" | "c"
) {
  const occupiedIds = new Set(items.map((item) => item.id));
  const seenIds = new Set<string>();

  return items.map((item) => {
    if (!seenIds.has(item.id)) {
      seenIds.add(item.id);
      return item;
    }

    const repairedItem = {
      ...item,
      id: nextEntityId(prefix, occupiedIds),
    };
    seenIds.add(repairedItem.id);
    return repairedItem;
  });
}

function focusEntityId(prefix: string) {
  void prefix;
  return newUuid();
}

function migratePersistedWorkspace(savedState: Partial<State>, currentState: State): State {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const entityId = (value: unknown) => typeof value === "string" && uuidPattern.test(value) ? value : newUuid();
  // Repair sync-poison / malformed rows on load instead of white-screening.
  const sanitized = sanitizeLoadedWorkspaceLists(savedState);
  const tasks = repairDuplicateIds(sanitized.tasks, "t");
  const taskIds = new Map(tasks.map((task) => [task.id, entityId(task.id)]));
  const events = repairDuplicateIds(sanitized.events, "e");
  const eventIds = new Map(events.map((event) => [event.id, event.kind === "lunch" ? lunchIdFor(new Date(event.start)) : entityId(event.id)]));
  const commitments = repairDuplicateIds(sanitized.commitments, "c");
  const commitmentIds = new Map(commitments.map((item) => [item.id, entityId(item.id)]));
  const focusRows = [...(savedState.focusHistory ?? currentState.focusHistory), ...(savedState.focusSession ? [savedState.focusSession] : [])];
  const focusIds = new Map(focusRows.map((session) => [session.id, entityId(session.id)]));
  const savedThoughts = sanitized.capturedDistractions as unknown as CapturedDistraction[];
  const thoughtIds = new Map(savedThoughts.map((thought) => [thought.id, entityId(thought.id)]));
  const migratedTasks = tasks.map((task) => ({
    ...task,
    id: taskIds.get(task.id)!,
    sourceDistractionId: task.sourceDistractionId ? thoughtIds.get(task.sourceDistractionId) ?? entityId(task.sourceDistractionId) : undefined,
  }));
  const migratedEvents = events.map((event) => ({ ...event, id: eventIds.get(event.id)!, taskId: event.taskId ? taskIds.get(event.taskId) ?? entityId(event.taskId) : undefined }));
  const migratedCommitments = commitments.map((item) => ({ ...item, id: commitmentIds.get(item.id)! }));
  const migratedSession = savedState.focusSession ? {
    ...savedState.focusSession,
    id: focusIds.get(savedState.focusSession.id)!,
    taskId: savedState.focusSession.taskId ? taskIds.get(savedState.focusSession.taskId) ?? entityId(savedState.focusSession.taskId) : undefined,
  } : currentState.focusSession;
  const migratedHistory = (savedState.focusHistory ?? currentState.focusHistory).map((session) => ({
    ...session,
    id: focusIds.get(session.id)!,
    taskId: session.taskId ? taskIds.get(session.taskId) ?? entityId(session.taskId) : undefined,
  }));
  const migratedThoughts = savedThoughts.map((thought) => ({
    ...thought,
    id: thoughtIds.get(thought.id)!,
    sessionId: thought.sessionId ? focusIds.get(thought.sessionId) ?? entityId(thought.sessionId) : undefined,
    taskId: thought.taskId ? taskIds.get(thought.taskId) ?? entityId(thought.taskId) : undefined,
    convertedTaskId: thought.convertedTaskId ? taskIds.get(thought.convertedTaskId) ?? entityId(thought.convertedTaskId) : undefined,
  }));
  const migratedInboxItems = (sanitized.inboxItems as unknown as InboxItem[]).map((item) => ({ ...item, id: entityId(item.id) }));
  return {
    ...currentState,
    ...savedState,
    tasks: migratedTasks,
    events: migratedEvents,
    commitments: migratedCommitments,
    focusSession: migratedSession,
    focusHistory: migratedHistory,
    focusArtifact: savedState.focusArtifact ?? currentState.focusArtifact ?? "arc",
    capturedDistractions: migratedThoughts,
    inboxItems: migratedInboxItems,
    assistantMessages: sanitized.assistantMessages as AssistantMessage[],
    firstPlan: savedState.firstPlan ?? currentState.firstPlan,
    // Persisted open must not REOPEN the overlay on a fresh load (initial
    // currentState.focusModeOpen is false, so reload still starts
    // closed) — but a cross-tab rehydrate while THIS tab is mid-session
    // must not slam it shut either (wave-2 QA P2 residual): forcing false
    // on every merge raced the overlay's restore whenever any other store
    // consumer rehydrated. Preserve open only when it is already open
    // here AND the merged session is still live.
    focusModeOpen: Boolean(
      currentState.focusModeOpen &&
      migratedSession &&
      (migratedSession.status === "running" || migratedSession.status === "paused"),
    ),
    deletedGoogleEventIds: Array.isArray(savedState.deletedGoogleEventIds)
      ? [...new Set(savedState.deletedGoogleEventIds.filter((id) => typeof id === "string" && id.length > 0 && id.length <= 1024))].slice(-1000)
      : currentState.deletedGoogleEventIds,
    todayBackground: savedState.todayBackground ?? currentState.todayBackground,
  };
}

/**
 * Tombstones for an event-list replacement (wave-2 QA P1 #6): EVERY path
 * that removes Google-linked events must record their Google ids, or the
 * next pull reimports them (delete-all/delete-last resurrection). Paths
 * that replace `events` include this in their set() via
 * `deletedGoogleEventIds: tombstonesFor(s, nextEvents)`.
 */
function tombstonesFor(
  state: { events: CalendarEvent[]; deletedGoogleEventIds: string[] },
  nextEvents: CalendarEvent[],
): string[] {
  return mergeGoogleTombstones(
    state.deletedGoogleEventIds,
    removedGoogleEventIds(state.events, nextEvents),
  );
}

function lunchIdFor(date: Date) {
  const day = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, "0")}${String(date.getDate()).padStart(2, "0")}`;
  return `00000000-0000-4000-8000-${day}0000`;
}

export const useStore = create<State>()(persist((set, get) => ({
  tasks: [],
  events: [],
  commitments: [],
  plannerPreferences: DEFAULT_PLANNER_PREFERENCES,
  onboardingCompleted: false,
  firstPlan: { status: "pending", step: 0, capacitySet: false },
  setFirstPlan: (patch) => set((s) => ({ firstPlan: { ...s.firstPlan, ...patch } })),
  selectedPlan: "free",
  completeOnboarding: (selectedPlan)=>set((s)=>({onboardingCompleted:true,selectedPlan,firstPlan:{...s.firstPlan,status:"done"}})),
  todayBackground: "mountains",
  setTodayBackground: (scene) => set({ todayBackground: scene }),
  focusSession: null,
  focusHistory: [],
  focusArtifact: "arc",
  setFocusArtifact: (focusArtifact) => set({ focusArtifact }),
  focusModeOpen: false,
  setFocusModeOpen: (focusModeOpen) => set({ focusModeOpen }),
  deletedGoogleEventIds: [],
  clearDeletedGoogleEventIds: (confirmedIds) => {
    if (!confirmedIds.length) return;
    const confirmed = new Set(confirmedIds);
    set((s) => ({ deletedGoogleEventIds: s.deletedGoogleEventIds.filter((id) => !confirmed.has(id)) }));
  },
  capturedDistractions: [],
  weeklyReviews: {},
  saveWeeklyReview: (record) => set((state) => ({
    weeklyReviews: { ...state.weeklyReviews, [record.weekStart]: record },
  })),
  decideWeeklyReviewAdjustment: (weekStart, decision) => {
    const state = get();
    const record = state.weeklyReviews[weekStart];
    if (!record?.adjustment || record.adjustmentDecision) return;
    if (decision === "dismissed") {
      set((s) => ({
        weeklyReviews: { ...s.weeklyReviews, [weekStart]: { ...record, adjustmentDecision: "dismissed" } },
      }));
      return;
    }
    const applied = applyAdjustmentToPreferences(state.plannerPreferences, record.adjustment);
    if (applied) {
      set((s) => ({
        plannerPreferences: applied.preferences,
        weeklyReviews: {
          ...s.weeklyReviews,
          [weekStart]: { ...record, adjustmentDecision: "approved", appliedChange: applied.description },
        },
      }));
      return;
    }
    // Note-type (or a typed change already at its bound): the accepted
    // text becomes a standing planner note, surfaced to the planner
    // prompt for the following weeks.
    const note: PlannerNote = {
      id: newUuid(),
      text: record.adjustment.text,
      weekStart,
      createdAt: Date.now(),
    };
    set((s) => ({
      plannerNotes: [...s.plannerNotes, note].slice(-12),
      weeklyReviews: {
        ...s.weeklyReviews,
        [weekStart]: {
          ...record,
          adjustmentDecision: "approved",
          appliedChange: "Saved as a standing note for next week's planning.",
        },
      },
    }));
  },
  dismissWeeklyReviewCard: (weekStart) => set((state) => {
    const record = state.weeklyReviews[weekStart];
    if (!record) return state;
    return { weeklyReviews: { ...state.weeklyReviews, [weekStart]: { ...record, cardDismissed: true } } };
  }),
  plannerNotes: [],
  inboxItems: [],
  assistantMessages: [],
  appendAssistantMessage: (message) => {
    const content = sanitizeAssistantContent(message.content);
    if (!content) return;
    set((state) => ({
      assistantMessages: [...state.assistantMessages, { role: message.role, content, id: newUuid(), createdAt: Date.now() }].slice(-100),
    }));
  },
  clearAssistantMessages: () => set({ assistantMessages: [] }),
  startFocusSession: (taskId, durationMinutes, kind = "focus") => {
    const { focusSession, tasks } = get();
    if (focusSession && (focusSession.status === "running" || focusSession.status === "paused")) return false;
    const previousHistory = focusSession ? recordFocusSession(get().focusHistory, focusSession) : get().focusHistory;
    const task = kind === "focus" ? tasks.find((item) => item.id === taskId && !item.completed) : undefined;
    const safeDuration = Math.max(1, Math.min(180, Math.round(Number.isFinite(durationMinutes) ? durationMinutes : 15)));
    const now = Date.now();
    set({
      focusSession: {
        id: focusEntityId("focus"),
        kind,
        taskId: task?.id,
        taskTitle: task?.title,
        durationMinutes: safeDuration,
        startedAt: now,
        status: "running",
        targetEndAt: now + safeDuration * 60_000,
        lastResumedAt: now,
        remainingMs: null,
        focusedMs: 0,
      },
      focusHistory: previousHistory,
      focusModeOpen: true,
    });
    return true;
  },
  pauseFocus: () => set((state) => {
    if (!state.focusSession) return state;
    if (state.focusSession.status === "running" && remainingMilliseconds(state.focusSession) === 0) {
      const completed = completeFocusSession(state.focusSession);
      return { focusSession: completed, focusHistory: recordFocusSession(state.focusHistory, completed), tasks: logFocusTimeToTasks(state.tasks, completed) };
    }
    const paused = pauseFocusSession(state.focusSession);
    return paused === state.focusSession ? state : { focusSession: paused };
  }),
  resumeFocus: () => set((state) => {
    if (!state.focusSession) return state;
    if (state.focusSession.status === "paused" && remainingMilliseconds(state.focusSession) === 0) {
      const completed = completeFocusSession({ ...state.focusSession, status: "running", targetEndAt: Date.now(), lastResumedAt: Date.now() });
      return { focusSession: completed, focusHistory: recordFocusSession(state.focusHistory, completed), tasks: logFocusTimeToTasks(state.tasks, completed) };
    }
    const resumed = resumeFocusSession(state.focusSession);
    return resumed === state.focusSession ? state : { focusSession: resumed };
  }),
  completeFocus: () => set((state) => {
    if (!state.focusSession) return state;
    const completed = completeFocusSession(state.focusSession);
    if (completed === state.focusSession) return state;
    return { focusSession: completed, focusHistory: recordFocusSession(state.focusHistory, completed), tasks: logFocusTimeToTasks(state.tasks, completed) };
  }),
  finishFocus: () => set((state) => {
    if (!state.focusSession || (state.focusSession.status !== "running" && state.focusSession.status !== "paused")) return state;
    const completed = completeFocusSession(state.focusSession, Date.now(), true);
    return { focusSession: completed, focusHistory: recordFocusSession(state.focusHistory, completed), tasks: logFocusTimeToTasks(state.tasks, completed) };
  }),
  endFocus: () => set((state) => {
    if (!state.focusSession) return state;
    if (state.focusSession.status === "running" && remainingMilliseconds(state.focusSession) === 0) {
      const completed = completeFocusSession(state.focusSession);
      return { focusSession: completed, focusHistory: recordFocusSession(state.focusHistory, completed), tasks: logFocusTimeToTasks(state.tasks, completed) };
    }
    const ended = endFocusSession(state.focusSession);
    if (ended === state.focusSession) return state;
    return { focusSession: ended, focusHistory: recordFocusSession(state.focusHistory, ended), focusModeOpen: false, tasks: logFocusTimeToTasks(state.tasks, ended) };
  }),
  captureDistraction: (text, category = "thought") => {
    const cleanText = sanitizeThoughtText(text);
    if (!cleanText) return "";
    const session = get().focusSession;
    const sessionId = session?.kind === "focus" ? session.id : undefined;
    const recentRetry = get().capturedDistractions.find((item) => item.text === cleanText && item.sessionId === sessionId && Date.now() - item.createdAt < 5_000);
    if (recentRetry) return recentRetry.id;
    const id = focusEntityId("thought");
    const thought: CapturedDistraction = {
      id,
      text: cleanText,
      createdAt: Date.now(),
      category,
      sessionId,
      taskId: sessionId ? session?.taskId : undefined,
      status: "unprocessed",
    };
    set((state) => ({ capturedDistractions: [thought, ...state.capturedDistractions] }));
    return id;
  },
  updateDistractionStatus: (id, status) => set((state) => ({
    capturedDistractions: state.capturedDistractions.map((thought) => thought.id === id && thought.status !== "converted"
      ? { ...thought, status }
      : thought),
  })),
  convertDistractionToTask: (id, title) => {
    const thought = get().capturedDistractions.find((item) => item.id === id);
    if (!thought) return undefined;
    if (thought.status === "converted") return thought.convertedTaskId;
    const previouslyCreatedTask = get().tasks.find((task) => task.sourceDistractionId === id);
    if (previouslyCreatedTask) {
      set((state) => ({ capturedDistractions: state.capturedDistractions.map((item) => item.id === id
        ? { ...item, status: "converted", convertedTaskId: previouslyCreatedTask.id }
        : item) }));
      return previouslyCreatedTask.id;
    }
    const taskId = get().createTask({
      title: title.trim() || thought.text,
      durationMinutes: 30,
      recurrence: { kind: "none" },
      project: "personal",
      notes: thought.text,
      sourceDistractionId: id,
    }, { autoSchedule: false });
    set((state) => ({
      capturedDistractions: state.capturedDistractions.map((item) => item.id === id
        ? { ...item, status: "converted", convertedTaskId: taskId }
        : item),
    }));
    return taskId;
  },
  recoveryUndoEvents: null,

  previewDayRecovery: (change) => {
    const { tasks, events, plannerPreferences } = get();
    const now = new Date();
    const targetWeek = weekStart(new Date(`${change.targetDate}T12:00:00`));
    const targetWeekEnd = addDays(targetWeek, 7);
    const completedTaskIds = new Set(tasks.filter((task) => task.completed).map((task) => task.id));
    const removedEvents = events.filter((event) => {
      if (event.kind !== "task" || !event.taskId || event.cancelled || event.locked || event.origin !== "aevia") return false;
      if (completedTaskIds.has(event.taskId)) return false;
      const start = new Date(event.start);
      return start >= now && start >= targetWeek && start < targetWeekEnd;
    });
    const removedIds = new Set(removedEvents.map((event) => event.id));
    const stableEvents = events
      .filter((event) => !removedIds.has(event.id))
      .map((event) => event.id === change.updatedEvent?.id
        ? { ...event, start: change.updatedEvent.start, durationMinutes: change.updatedEvent.durationMinutes }
        : event);
    const eventsForPlanner = change.unavailableEvent
      ? [...stableEvents, { id: "recovery-unavailable-preview", ...change.unavailableEvent }]
      : stableEvents;
    const plan = buildPlan(tasks, eventsForPlanner, plannerPreferences, now, targetWeek);
    const atRiskIds = new Set(plan.unscheduled);
    const proposedTaskEvents = plan.blocks.map((block) => ({
      title: block.task.title,
      start: block.start,
      durationMinutes: block.durationMinutes,
      kind: "task" as const,
      taskId: block.task.id,
      project: block.task.project,
      colorIndex: block.task.colorIndex ?? 3,
      origin: "aevia" as const,
    }));
    return {
      reason: change.reason,
      weekStartMs: targetWeek.getTime(),
      removedEvents,
      updatedEvents: change.updatedEvent ? [change.updatedEvent] : [],
      addedEvents: change.unavailableEvent ? [change.unavailableEvent] : [],
      proposedTaskEvents,
      atRiskTaskTitles: tasks.filter((task) => atRiskIds.has(task.id)).map((task) => task.title),
      atRisk: tasks.filter((task) => atRiskIds.has(task.id)).map((task) => ({ title: task.title, unscheduledMinutes: plan.unscheduledMinutesByTask[task.id] ?? 0 })),
      lateTaskTitles: tasks.filter((task) => plan.late.includes(task.id)).map((task) => task.title),
    };
  },

  applyDayRecovery: (proposal) =>
    set((state) => {
      const removeIds = new Set(proposal.removedEvents.map((event) => event.id));
      const updatedEvents = state.events
        .filter((event) => !removeIds.has(event.id))
        .map((event) => {
          const update = proposal.updatedEvents.find((item) => item.id === event.id);
          return update ? { ...event, start: update.start, durationMinutes: update.durationMinutes } : event;
        });
      const usedIds = new Set(updatedEvents.map((event) => event.id));
      const additions = [...proposal.addedEvents, ...proposal.proposedTaskEvents].map((event) => ({
        ...event,
        id: nextEntityId("e", usedIds),
      }));
      const nextEvents = [...updatedEvents, ...additions];
      return {
        recoveryUndoEvents: state.events,
        events: nextEvents,
        deletedGoogleEventIds: tombstonesFor(state, nextEvents),
      };
    }),

  undoDayRecovery: () => {
    const snapshot = get().recoveryUndoEvents;
    if (!snapshot) return false;
    set((s) => {
      const restoredGoogleIds = new Set(snapshot.map((e) => e.googleEventId).filter(Boolean) as string[]);
      return {
        events: snapshot,
        recoveryUndoEvents: null,
        deletedGoogleEventIds: tombstonesFor(s, snapshot).filter((id) => !restoredGoogleIds.has(id)),
      };
    });
    return true;
  },

  updatePlannerPreferences: (preferences) =>
    set((s) => {
      const lunchChanged =
        preferences.lunchStartMinutes !== s.plannerPreferences.lunchStartMinutes ||
        preferences.lunchDurationMinutes !== s.plannerPreferences.lunchDurationMinutes ||
        preferences.lunchEnabled !== s.plannerPreferences.lunchEnabled || preferences.lunchMode !== s.plannerPreferences.lunchMode || preferences.lunchWindowStartMinutes !== s.plannerPreferences.lunchWindowStartMinutes || preferences.lunchWindowEndMinutes !== s.plannerPreferences.lunchWindowEndMinutes;
      const nextEvents = lunchChanged
        ? s.events.filter((event) => event.kind !== "lunch")
        : s.events;
      return {
        plannerPreferences: preferences,
        events: nextEvents,
        deletedGoogleEventIds: tombstonesFor(s, nextEvents),
      };
    }),

  ensureLunchEvents: (baseWeekMs) => {
    if (get().plannerPreferences.lunchEnabled === false || get().plannerPreferences.lunchMode === "off") {
      set((s) => {
        const nextEvents = s.events.filter((event) => event.kind !== "lunch");
        return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
      });
      return { added: false, noFitDays: [] };
    }
    let addedLunch = false;
    const noFitDays: string[] = [];
    set((s) => {
      const baseWeek = baseWeekMs ? new Date(baseWeekMs) : weekStart();
      const activePlanningWeek = planningWeekStart(new Date());
      const canReplanThisWeek =
        weekStart(baseWeek).getTime() === activePlanningWeek.getTime();
      const now = new Date();
      const lunches: CalendarEvent[] = [];
      const movedLunches = new Map<string, string>();
      const removedLunchIds = new Set<string>();
      for (let dayIndex = 0; dayIndex < 5; dayIndex += 1) {
        const day = addDays(baseWeek, dayIndex);
        const id = lunchIdFor(day);
        const existingLunch = s.events.find((event) => event.id === id && event.kind === "lunch");
        const dayStart = new Date(day);
        dayStart.setHours(0, 0, 0, 0);
        const nextDay = addDays(dayStart, 1);
        const dayEvents = s.events.filter((event) => {
          if (event.id === id || event.cancelled) return false;
          const start = new Date(event.start);
          return start >= dayStart && start < nextDay;
        });
        const hasExplicitLunch = dayEvents.some((event) => /\b(lunch|meal)\b/i.test(event.title));
        if (hasExplicitLunch) {
          if (existingLunch?.origin === "aevia") removedLunchIds.add(id);
          continue;
        }
        const preferredStart = new Date(
          makeIsoAt(dayIndex, s.plannerPreferences.lunchStartMinutes, baseWeek)
        );
        const fixedEvents = s.events.filter((event) => {
          if (event.id === id) return false;
          const task = event.taskId
            ? s.tasks.find((item) => item.id === event.taskId)
            : undefined;
          const isFutureMovableTask =
            canReplanThisWeek &&
            new Date(event.start) >= now &&
            event.taskId &&
            task &&
            !task.completed &&
            !event.locked &&
            event.origin !== "user";
          return !isBlockingCalendarEvent(event) || !isFutureMovableTask;
        });
        // Recurrence-expanded placement (lib/planner.ts): a daily shift
        // blocks lunch every day, and null means no lunch fits that day.
        const lunchStart = findLunchStart(
          preferredStart,
          day,
          s.plannerPreferences,
          [...fixedEvents, ...lunches]
        );
        if (!lunchStart) {
          if (existingLunch?.origin === "aevia") removedLunchIds.add(id);
          noFitDays.push(`${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`);
          continue;
        }
        if (existingLunch) {
          if (existingLunch.origin !== "user" && new Date(existingLunch.start).getTime() !== lunchStart.getTime()) {
            movedLunches.set(id, lunchStart.toISOString());
          }
        } else {
          lunches.push({
            id,
            title: "Lunch",
            start: lunchStart.toISOString(),
            durationMinutes: s.plannerPreferences.lunchDurationMinutes,
            kind: "lunch",
            origin: "aevia",
            project: "personal",
            colorIndex: 1,
            locked: s.plannerPreferences.lunchMode === "fixed",
          });
        }
      }
      const events = s.events
        .filter((event) => !removedLunchIds.has(event.id))
        .map((event) => movedLunches.has(event.id) ? { ...event, start: movedLunches.get(event.id)! } : event);
      if (lunches.length === 0 && movedLunches.size === 0 && removedLunchIds.size === 0) return s;
      addedLunch = lunches.length > 0;
      const nextEvents = [...events, ...lunches];
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
    });
    return { added: addedLunch, noFitDays };
  },

  createCommitment: (rawCommitment) => {
    const c = sanitizeCommitmentInput(rawCommitment);
    const usedIds = new Set(get().commitments.map((commitment) => commitment.id));
    const id = nextEntityId("c", usedIds);
    set((s) => ({ commitments: [{ id, ...c }, ...s.commitments] }));
    // Materialise the next due occurrence as a real, planner-visible task.
    get().ensureCommitmentTasks();
    return id;
  },

  updateCommitment: (id, rawUpdates) => {
    const updates = sanitizeCommitmentInput(rawUpdates);
    const existing = get().commitments.find((c) => c.id === id);
    if (!existing) return;
    const cadenceChanged = updates.cadence !== undefined
      && JSON.stringify(updates.cadence) !== JSON.stringify(existing.cadence);
    set((s) => {
      const nextEvents = cadenceChanged
        ? s.events.filter((e) => {
            const owner = s.tasks.find((t) => t.id === e.taskId);
            return !(owner?.commitmentId === id && !owner.completed);
          })
        : s.events;
      return {
        commitments: s.commitments.map((c) => c.id === id
          ? { ...c, ...updates, lastMaterialisedOccurrence: cadenceChanged ? undefined : c.lastMaterialisedOccurrence }
          : c),
        // A cadence change invalidates the pending materialised task;
        // other edits (title/minutes/project/notes/color) sync into it
        // instead of leaving the pending occurrence stale.
        tasks: cadenceChanged
          ? s.tasks.filter((t) => !(t.commitmentId === id && !t.completed))
          : s.tasks.map((t) => t.commitmentId === id && !t.completed
            ? {
                ...t,
                title: updates.title ?? t.title,
                durationMinutes: updates.estimatedMinutes ?? t.durationMinutes,
                project: updates.project ?? t.project,
                notes: updates.notes ?? t.notes,
                colorIndex: updates.colorIndex ?? t.colorIndex,
              }
            : t),
        events: nextEvents,
        deletedGoogleEventIds: tombstonesFor(s, nextEvents),
      };
    });
    get().ensureCommitmentTasks();
  },

  removeCommitment: (id) =>
    set((s) => {
      const pendingTaskIds = new Set(
        s.tasks.filter((t) => t.commitmentId === id && !t.completed).map((t) => t.id),
      );
      const nextEvents = s.events.filter((e) => !e.taskId || !pendingTaskIds.has(e.taskId));
      return {
        commitments: s.commitments.filter((c) => c.id !== id),
        // Completed occurrence history stays; pending materialised tasks go.
        tasks: s.tasks.filter((t) => !pendingTaskIds.has(t.id)),
        events: nextEvents,
        deletedGoogleEventIds: tombstonesFor(s, nextEvents),
      };
    }),

  ensureCommitmentTasks: () => {
    let created = 0;
    for (const commitment of get().commitments) {
      const occurrence = nextCommitmentOccurrence(commitment.cadence);
      const occurrenceIso = occurrence.toISOString();
      if (commitment.lastMaterialisedOccurrence
        && new Date(commitment.lastMaterialisedOccurrence) >= occurrence) continue;
      // One pending occurrence at a time: an uncompleted materialised task
      // (today's or an overdue earlier one) blocks piling up the next.
      const alreadyThere = get().tasks.some(
        (t) => t.commitmentId === commitment.id && !t.completed,
      );
      if (alreadyThere) continue;
      if (!alreadyThere) {
        get().createTask({
          title: commitment.title,
          durationMinutes: commitment.estimatedMinutes ?? 60,
          deadline: occurrenceIso,
          recurrence: { kind: "none" },
          project: commitment.project,
          notes: commitment.notes,
          colorIndex: commitment.colorIndex,
          commitmentId: commitment.id,
          commitmentOccurrence: occurrenceIso,
        });
        created += 1;
      }
      set((s) => ({
        commitments: s.commitments.map((c) => c.id === commitment.id
          ? { ...c, lastMaterialisedOccurrence: occurrenceIso }
          : c),
      }));
    }
    return created;
  },

  createInboxItem: (item) => {
    const usedIds = new Set(get().inboxItems.map((entry) => entry.id));
    const id = nextEntityId("c", usedIds);
    const clean = { ...item, title: sanitizeInboxTitle(item.title), snippet: item.snippet?.slice(0, 2000) };
    set((state) => ({ inboxItems: [{ id, ...clean }, ...state.inboxItems] }));
    return id;
  },
  updateInboxItem: (id, updates) => set((state) => ({ inboxItems: state.inboxItems.map((item) => item.id === id ? { ...item, ...updates, title: updates.title !== undefined ? sanitizeInboxTitle(updates.title) : item.title, snippet: updates.snippet !== undefined ? updates.snippet.slice(0, 2000) : item.snippet } : item) })),
  removeInboxItem: (id) => set((state) => ({ inboxItems: state.inboxItems.filter((item) => item.id !== id) })),

  clearPlan: () =>
    set((s) => ({
      tasks: [],
      events: [],
      recoveryUndoEvents: null,
      // Delete-all must tombstone every Google-linked event, or the next
      // pull reimports the whole plan (QA P1 #6).
      deletedGoogleEventIds: tombstonesFor(s, []),
    })),

  scheduleTaskBeforeDeadline: (taskId) => {
    const { tasks, plannerPreferences } = get();
    const task = tasks.find((item) => item.id === taskId);
    if (!task?.deadline) return;

    const now = new Date();
    const deadline = new Date(task.deadline);
    if (deadline <= now) return;

    let targetWeek = planningWeekStart(now);
    const deadlineWeek = weekStart(deadline);
    const plannedEvents: CalendarEvent[] = [];
    const futureScheduledMinutes = () =>
      [...get().events, ...plannedEvents]
        .filter(
          (event) =>
            event.taskId === taskId &&
            isBlockingCalendarEvent(event) &&
            new Date(event.start) >= now
        )
        .reduce((sum, event) => sum + event.durationMinutes, 0);

    // Cap the horizon: a far-future deadline must not loop week-by-week
    // for years materialising lunch events (2035 ≈ 2,350 events).
    const horizonWeek = addDays(planningWeekStart(now), 7 * 26);
    let weeksSearched = 0;
    while (
      targetWeek <= deadlineWeek &&
      targetWeek <= horizonWeek &&
      weeksSearched < 27 &&
      futureScheduledMinutes() < task.durationMinutes
    ) {
      weeksSearched += 1;
      const earliestSlot = new Date(targetWeek);
      earliestSlot.setHours(0, 0, 0, 0);
      earliestSlot.setMinutes(plannerPreferences.workStartMinutes);
      if (
        targetWeek.getTime() === weekStart(now).getTime() &&
        now > earliestSlot
      ) {
        earliestSlot.setTime(now.getTime());
      }
      if (deadline <= earliestSlot) break;

      const usedIds = new Set([
        ...get().events.map((event) => event.id),
        ...plannedEvents.map((event) => event.id),
      ]);
      const plan = buildPlan(
        [task],
        [...get().events, ...plannedEvents],
        plannerPreferences,
        now,
        targetWeek
      );
      if (plan.blocks.length > 0) get().ensureLunchEvents(targetWeek.getTime());
      for (const block of plan.blocks) {
        const event: CalendarEvent = {
          id: nextEntityId("e", usedIds),
          title: block.task.title,
          start: block.start,
          durationMinutes: block.durationMinutes,
          kind: "task",
          taskId: block.task.id,
          project: block.task.project,
          colorIndex: block.task.colorIndex ?? 3,
          origin: "aevia",
        };
        plannedEvents.push(event);
      }
      targetWeek = addDays(targetWeek, 7);
    }

    if (plannedEvents.length > 0) {
      set((state) => ({ events: [...state.events, ...plannedEvents] }));
    }
  },

  createTask: (rawTask, options) => {
    const t = sanitizeTaskInput(rawTask);
    const usedIds = new Set(get().tasks.map((task) => task.id));
    const id = nextEntityId("t", usedIds);
    set((s) => ({ tasks: [{ id, ...t }, ...s.tasks] }));
    if (options?.autoSchedule !== false) {
      if (t.deadline) get().scheduleTaskBeforeDeadline(id);
      else get().scheduleUnscheduledTask(id);
    }
    return id;
  },

  createTaskWithOutcome: (t, options) => {
    const before = new Set(get().events.map((e) => e.id));
    const taskId = get().createTask(t, options);
    const placedBlocks = get().events
      .filter((e) => e.taskId === taskId && !before.has(e.id) && !e.cancelled)
      .map((e) => ({ id: e.id, start: e.start, durationMinutes: e.durationMinutes }));
    const scheduledMinutes = placedBlocks.reduce((sum, b) => sum + b.durationMinutes, 0);
    const unscheduledMinutes = Math.max(0, t.durationMinutes - scheduledMinutes);
    const reason = unscheduledMinutes === 0 ? undefined
      : t.deadline && new Date(t.deadline) <= new Date() ? "deadline-passed" as const
      : scheduledMinutes > 0 ? "outside-capacity" as const : "no-slot" as const;
    return { taskId, placedBlocks, scheduledMinutes, unscheduledMinutes, reason };
  },
  undoPlacement: (eventIds) => { get().deleteEvents(eventIds); },

  createEvent: (rawEvent) => {
    const e = sanitizeEventInput(rawEvent);
    if (!Number.isFinite(new Date(e.start).getTime())) {
      return { created: false, movedTask: false, eventId: "", message: "That event start time isn’t a valid date." };
    }
    const result = { created: true, movedTask: false, eventId: "", message: undefined as string | undefined };
    set((s) => {
      const usedIds = new Set(s.events.map((event) => event.id));
      result.eventId = nextEntityId("e", usedIds);
      return {
        events: [{ id: result.eventId, ...e }, ...s.events],
      };
    });
    return result;
  },

  previewConflictReplan: (eventId, occurrenceStart) => {
    const { events, tasks, plannerPreferences } = get();
    const addedEvent = events.find((event) => event.id === eventId);
    if (!addedEvent) return null;
    const addedStart = occurrenceStart ? new Date(occurrenceStart) : new Date(addedEvent.start);
    if (!Number.isFinite(addedStart.getTime())) return null;
    const addedInstance = { ...addedEvent, start: addedStart.toISOString() };
    const rangeStart = new Date(addedStart);
    rangeStart.setHours(0, 0, 0, 0);
    const rangeEnd = addDays(rangeStart, 1);
    const eventOverlaps = findCalendarOverlaps(events, rangeStart.getTime(), rangeEnd.getTime()).filter((overlap) =>
      (overlap.first.id === eventId && overlap.firstOccurrenceStart === addedInstance.start) ||
      (overlap.second.id === eventId && overlap.secondOccurrenceStart === addedInstance.start)
    );
    const overlaps = eventOverlaps.map((overlap) => overlap.first.id === eventId ? overlap.second : overlap.first);
    if (overlaps.length === 0) return null;

    const conflicts = overlaps.filter((event) =>
      event.kind === "task" && Boolean(event.taskId) && !event.locked && event.origin === "aevia"
    );
    if (conflicts.length === 0) {
      return { overlaps, details: eventOverlaps, conflicts: [], displaced: [], replacements: [], unscheduledTaskTitles: [] };
    }

    const now = new Date();
    const targetWeek = weekStart(addedStart);
    const targetWeekEnd = addDays(targetWeek, 7);
    const conflictedTaskIds = new Set(conflicts.map((event) => event.taskId).filter((id): id is string => Boolean(id)));
    const replaceable = events.filter((event) =>
      event.taskId &&
      conflictedTaskIds.has(event.taskId) &&
      event.kind === "task" && isBlockingCalendarEvent(event) && !event.locked && event.origin === "aevia" &&
      new Date(event.start) >= targetWeek && new Date(event.start) < targetWeekEnd && new Date(event.start) >= now
    );
    const replaceIds = new Set(replaceable.map((event) => event.id));
    const stableEvents = events.filter((event) => !replaceIds.has(event.id));
    const replannedTaskIds = new Set(replaceable.map((event) => event.taskId).filter((id): id is string => Boolean(id)));
    const replannedTasks = tasks.filter((task) => replannedTaskIds.has(task.id) && !task.completed);
    const firstPlan = buildPlan(replannedTasks, stableEvents, plannerPreferences, now, targetWeek);
    const firstUnscheduledIds = new Set(firstPlan.unscheduled);
    const conflictIds = new Set(conflicts.map((event) => event.id));
    const preservedEvents = replaceable.filter((event) =>
      firstUnscheduledIds.has(event.taskId!) && !conflictIds.has(event.id)
    );
    const preservedIds = new Set(preservedEvents.map((event) => event.id));
    const plan = preservedEvents.length
      ? buildPlan(replannedTasks, [...stableEvents, ...preservedEvents], plannerPreferences, now, targetWeek)
      : firstPlan;
    const plannedMinutesByTask = new Map<string, number>();
    for (const block of plan.blocks) {
      plannedMinutesByTask.set(block.task.id, (plannedMinutesByTask.get(block.task.id) ?? 0) + block.durationMinutes);
    }
    const stableMinutesByTask = new Map<string, number>();
    for (const event of stableEvents) {
      if (!isBlockingCalendarEvent(event) || !event.taskId || new Date(event.start) < now) continue;
      stableMinutesByTask.set(event.taskId, (stableMinutesByTask.get(event.taskId) ?? 0) + event.durationMinutes);
    }
    const unscheduledIds = new Set([
      ...plan.unscheduled,
      ...replannedTasks.filter((task) =>
        (plannedMinutesByTask.get(task.id) ?? 0) + (stableMinutesByTask.get(task.id) ?? 0) < task.durationMinutes
      ).map((task) => task.id),
    ]);
    const replacements = plan.blocks
      .filter((block) => !unscheduledIds.has(block.task.id))
      .map((block) => ({
        title: block.task.title,
        start: block.start,
        durationMinutes: block.durationMinutes,
        kind: "task" as const,
        taskId: block.task.id,
        project: block.task.project,
        colorIndex: block.task.colorIndex ?? 3,
        origin: "aevia" as const,
      }));
    const displaced = replaceable.filter((event) =>
      !preservedIds.has(event.id) && !unscheduledIds.has(event.taskId!)
    );
    return {
      overlaps,
      details: eventOverlaps,
      conflicts,
      displaced,
      replacements,
      unscheduledTaskTitles: replannedTasks.filter((task) => unscheduledIds.has(task.id)).map((task) => task.title),
    };
  },

  applyConflictReplan: (proposal) => {
    let applied = false;
    set((s) => {
      const currentById = new Map(s.events.map((event) => [event.id, event]));
      if (proposal.displaced.some((event) => !currentById.has(event.id))) return s;
      const snapshots = [...proposal.overlaps, ...proposal.displaced, ...proposal.details.flatMap((overlap) => [overlap.first, overlap.second])];
      if (snapshots.some((snapshot) => {
        const current = currentById.get(snapshot.id);
        return !current || current.start !== snapshot.start || current.durationMinutes !== snapshot.durationMinutes || current.title !== snapshot.title || current.kind !== snapshot.kind || current.cancelled !== snapshot.cancelled || current.availability !== snapshot.availability || current.responseStatus !== snapshot.responseStatus || current.locked !== snapshot.locked || current.origin !== snapshot.origin || current.taskId !== snapshot.taskId || current.allDay !== snapshot.allDay;
      })) return s;
      const removeIds = new Set(proposal.displaced.map((event) => event.id));
      const usedIds = new Set(s.events.filter((event) => !removeIds.has(event.id)).map((event) => event.id));
      const replacements = proposal.replacements.map((event) => ({
        ...event,
        id: nextEntityId("e", usedIds),
      }));
      const nextEvents = [...s.events.filter((event) => !removeIds.has(event.id)), ...replacements];
      const replacementIds = new Set(replacements.map((event) => event.id));
      const replacementIntervals = replacements.map(calendarEventInterval).filter((interval): interval is { start: number; end: number } => interval !== null);
      const validationStart = replacementIntervals.length ? Math.min(...replacementIntervals.map((interval) => interval.start)) : 0;
      const validationEnd = replacementIntervals.length ? Math.max(...replacementIntervals.map((interval) => interval.end)) : 0;
      const stillConflicts = replacementIntervals.length > 0 && findCalendarOverlaps(nextEvents, validationStart, validationEnd).some((overlap) =>
        replacementIds.has(overlap.first.id) || replacementIds.has(overlap.second.id)
      );
      if (stillConflicts) return s;
      applied = true;
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
    });
    return applied;
  },

  addEvents: (eventsToAdd) => {
    const createdIds: string[] = [];
    set((s) => {
      const usedIds = new Set(s.events.map((event) => event.id));
      const newEvents = eventsToAdd
        .map((event) => sanitizeEventInput(event))
        .filter((event) => Number.isFinite(new Date(event.start).getTime()))
        .map((event) => {
        const id = nextEntityId("e", usedIds);
        createdIds.push(id);
        return { id, ...event };
      });
      return { events: [...s.events, ...newEvents] };
    });
    return createdIds;
  },

  setEventKind: (eventId, kind) => {
    set((state) => {
      const event = state.events.find((item) => item.id === eventId);
      if (!event || event.kind === "lunch") return state;
      if (event.kind === kind && (kind !== "task" || event.taskId)) return state;

      let taskId = event.taskId;
      let tasks = state.tasks;
      if (kind === "task" && !taskId) {
        taskId = nextEntityId("t", new Set(tasks.map((task) => task.id)));
        tasks = [{
          id: taskId,
          ...sanitizeTaskInput({
          title: event.title,
          durationMinutes: event.durationMinutes,
          deadline: event.start,
          recurrence: { kind: "none" },
          project: event.project ?? "personal",
          colorIndex: event.colorIndex,
          }),
        }, ...tasks];
      } else if (kind !== "task") {
        const hasOtherActiveTaskSession = taskId && state.events.some((item) =>
          item.id !== eventId && item.taskId === taskId && item.kind === "task" && !item.cancelled
        );
        if (taskId && !hasOtherActiveTaskSession) {
          tasks = tasks.filter((task) => task.id !== taskId);
        }
        taskId = undefined;
      }

      return {
        tasks,
        events: state.events.map((item) => item.id !== eventId ? item : {
          ...item,
          kind,
          taskId,
          locked: kind === "task" ? true : item.locked,
          origin: "user",
        }),
      };
    });
  },

  syncUnlinkedTaskEvents: () => {
    set((state) => {
      const unlinked = state.events.filter((event) =>
        event.kind === "task" && !event.taskId && !event.cancelled
      );
      const staleTaskIds = new Set(state.tasks.filter((task) => {
        if (task.completed) return false;
        const stillHasTaskSession = state.events.some((event) =>
          event.kind === "task" && event.taskId === task.id && !event.cancelled
        );
        if (stillHasTaskSession) return false;
        return state.events.some((event) =>
          (event.kind === "focus" || event.kind === "meeting") &&
          !event.cancelled &&
          event.title === task.title &&
          event.start === task.deadline &&
          event.durationMinutes === task.durationMinutes &&
          (event.project ?? "personal") === task.project
        );
      }).map((task) => task.id));
      if (unlinked.length === 0 && staleTaskIds.size === 0) return state;

      const usedTaskIds = new Set(state.tasks.map((task) => task.id));
      const createdTasks: Task[] = [];
      const taskIdByEventId = new Map<string, string>();
      for (const event of unlinked) {
        const taskId = nextEntityId("t", usedTaskIds);
        taskIdByEventId.set(event.id, taskId);
        createdTasks.push({
          id: taskId,
          ...sanitizeTaskInput({
          title: event.title,
          durationMinutes: event.durationMinutes,
          deadline: event.start,
          recurrence: { kind: "none" },
          project: event.project ?? "personal",
          colorIndex: event.colorIndex,
          }),
        });
      }
      return {
        tasks: [...createdTasks, ...state.tasks.filter((task) => !staleTaskIds.has(task.id))],
        events: state.events.map((event) => {
          const taskId = taskIdByEventId.get(event.id);
          return taskId ? { ...event, taskId } : event;
        }),
      };
    });
  },

  updateEvent: (eventId, rawUpdates) => {
    const updates = sanitizeEventInput(rawUpdates);
    if (updates.start !== undefined && !Number.isFinite(new Date(updates.start).getTime())) {
      return { updated: false, movedTask: false, message: "That event start time isn’t a valid date." };
    }
    const result = { updated: false, movedTask: false, message: undefined as string | undefined };
    set((s) => {
      const current = s.events.find((event) => event.id === eventId);
      if (!current) {
        result.message = "This event is no longer on the calendar.";
        return s;
      }
      result.updated = true;
      const updatedEvents = s.events
          .map((event) =>
            event.id === eventId
              ? {
                  ...event,
                  ...updates,
                  origin: "user" as const,
                  locked: event.taskId || event.kind === "lunch" ? true : event.locked,
                }
              : event
          );
      const nextEvents = mergeAdjacentTaskBlocks(updatedEvents, eventId);
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
    });
    return result;
  },

  scheduleTaskAt: (taskId, start) => {
    const task = get().tasks.find((item) => item.id === taskId);
    if (!task) {
      return { ok: false, blockMinutes: 0, remainderMinutes: 0, remainderScheduledMinutes: 0, reason: "not-found" as const, message: "This task no longer exists." };
    }
    if (task.completed) {
      return { ok: false, blockMinutes: 0, remainderMinutes: 0, remainderScheduledMinutes: 0, reason: "completed" as const, message: "This task is already completed." };
    }
    const now = new Date();
    const alreadyScheduled = get().events
      .filter((event) => event.taskId === taskId && isBlockingCalendarEvent(event) && new Date(event.start) >= now)
      .reduce((sum, event) => sum + event.durationMinutes, 0);
    const startMs = new Date(start).getTime();
    const busy = Number.isFinite(startMs)
      ? expandCalendarEventOccurrences(get().events, startMs, startMs + MAX_FOCUS_BLOCK_MINUTES * 60_000)
          .filter((occurrence) => isBlockingCalendarEvent(occurrence.event))
          .map((occurrence) => ({ startMs: occurrence.start, endMs: occurrence.end, title: occurrence.event.title }))
      : [];
    const plan = planScheduleAt({
      startIso: start,
      now,
      deadline: task.deadline,
      durationMinutes: task.durationMinutes,
      alreadyScheduledMinutes: alreadyScheduled,
      maxBlockMinutes: MAX_FOCUS_BLOCK_MINUTES,
      busy,
    });
    if (!plan.ok) return { ...plan, remainderScheduledMinutes: 0 };
    const usedIds = new Set(get().events.map((event) => event.id));
    const eventId = nextEntityId("e", usedIds);
    set((state) => ({
      events: [...state.events, {
        id: eventId,
        title: task.title,
        start: new Date(start).toISOString(),
        durationMinutes: plan.blockMinutes,
        kind: "task" as const,
        project: task.project,
        taskId: task.id,
        colorIndex: task.colorIndex ?? 3,
        locked: true,
        origin: "user" as const,
      }],
    }));
    // Schedule the remainder instead of silently dropping it, then report
    // the honest total outcome to the caller for its toast.
    let remainderScheduledMinutes = 0;
    if (plan.remainderMinutes > 0) {
      const beforeIds = new Set(get().events.map((event) => event.id));
      if (task.deadline) get().scheduleTaskBeforeDeadline(taskId);
      else get().scheduleUnscheduledTask(taskId);
      remainderScheduledMinutes = get().events
        .filter((event) => event.taskId === taskId && !beforeIds.has(event.id) && !event.cancelled)
        .reduce((sum, event) => sum + event.durationMinutes, 0);
    }
    const unscheduled = plan.remainderMinutes - remainderScheduledMinutes;
    return {
      ...plan,
      eventId,
      remainderScheduledMinutes,
      message: unscheduled > 0
        ? `Placed ${plan.blockMinutes + remainderScheduledMinutes}m of ${task.durationMinutes}m; ${unscheduled}m still needs a slot.`
        : `Placed ${plan.blockMinutes + remainderScheduledMinutes}m${plan.remainderMinutes > 0 ? " (split across sessions)" : ""}.`,
    };
  },

  toggleComplete: (id) => {
    const task = get().tasks.find((item) => item.id === id);
    if (!task) return;
    const completing = !task.completed;
    const now = Date.now();
    // Reopening withdraws the spawned next occurrence (if still pending)
    // so the series does not duplicate.
    const spawnToWithdraw = !completing && task.spawnedNextTaskId
      ? get().tasks.find((t) => t.id === task.spawnedNextTaskId && !t.completed)
      : undefined;
    // Reopening a commitment occurrence withdraws the pending next
    // occurrence(s) completion created — otherwise two pendings pile up
    // and grow on every complete/reopen cycle (QA P2).
    const commitmentWithdrawals = !completing
      ? commitmentOccurrencesToWithdraw(get().tasks, task)
      : [];
    const withdrawTaskIds = new Set([
      ...(spawnToWithdraw ? [spawnToWithdraw.id] : []),
      ...commitmentWithdrawals.map((t) => t.id),
    ]);
    set((s) => ({
      tasks: s.tasks
        .filter((item) => !withdrawTaskIds.has(item.id))
        .map((item) =>
          item.id === id ? { ...item, completed: completing, completedAt: completing ? new Date(now).toISOString() : undefined, spawnedNextTaskId: completing ? item.spawnedNextTaskId : undefined } : item
        ),
      events: s.events
        .filter((event) => !event.taskId || !withdrawTaskIds.has(event.taskId))
        .map((event) => {
        if (event.taskId !== id) return event;
        if (completing && event.completionPromptAskedAt && !event.completionPromptResponse) {
          event = { ...event, completionPromptResponse: "done" };
        }
        if (!completing) {
          // Restore only future blocks that still fit: restoring past or
          // now-overlapping blocks unconditionally recreated phantom time.
          if (event.cancelledByTaskCompletion) {
            const start = new Date(event.start).getTime();
            const end = start + event.durationMinutes * 60_000;
            const overlaps = s.events.some((other) => {
              if (other.id === event.id || !isBlockingCalendarEvent(other)) return false;
              const otherStart = new Date(other.start).getTime();
              return start < otherStart + other.durationMinutes * 60_000 && end > otherStart;
            });
            if (start < now || overlaps) return { ...event, cancelledByTaskCompletion: undefined };
            return { ...event, cancelled: false, cancelledByTaskCompletion: undefined };
          }
          if (event.taskCompletionOriginalDurationMinutes !== undefined) {
            return { ...event, durationMinutes: event.taskCompletionOriginalDurationMinutes, taskCompletionOriginalDurationMinutes: undefined };
          }
          return event;
        }
        if (event.cancelled) return event;
        const start = new Date(event.start).getTime();
        const end = start + event.durationMinutes * 60_000;
        if (end <= now) return event;
        if (start >= now) return { ...event, cancelled: true, cancelledByTaskCompletion: true };
        const elapsedMinutes = Math.floor((now - start) / 60_000);
        if (elapsedMinutes < 1) return { ...event, cancelled: true, cancelledByTaskCompletion: true };
        return { ...event, durationMinutes: elapsedMinutes, taskCompletionOriginalDurationMinutes: event.durationMinutes };
      }),
      deletedGoogleEventIds: tombstonesFor(
        s,
        s.events.filter((event) => !event.taskId || !withdrawTaskIds.has(event.taskId)),
      ),
      // Reopened occurrence is again the latest materialised one, so
      // ensureCommitmentTasks does not immediately re-create the next.
      commitments: commitmentWithdrawals.length && task.commitmentId
        ? s.commitments.map((c) => c.id === task.commitmentId
          ? { ...c, lastMaterialisedOccurrence: task.commitmentOccurrence }
          : c)
        : s.commitments,
    }));

    if (!completing) return;

    // Recurring tasks spawn their next occurrence instead of dying.
    const recurrence = normalizeRecurrence(task.recurrence, task.deadline ? new Date(task.deadline) : null);
    if (recurrence.kind !== "none") {
      const nextDeadline = nextRecurrenceDeadline({ recurrence, deadline: task.deadline }, new Date(now));
      if (nextDeadline) {
        const spawnId = deterministicSpawnId(task.id, nextDeadline.toISOString());
        if (!get().tasks.some((t) => t.id === spawnId)) {
          set((s) => ({
            tasks: [{
              ...task,
              id: spawnId,
              recurrence,
              deadline: nextDeadline.toISOString(),
              completed: false,
              completedAt: undefined,
              spawnedNextTaskId: undefined,
              sourceDistractionId: undefined,
              commitmentId: undefined,
              commitmentOccurrence: undefined,
            }, ...s.tasks.map((t) => t.id === id ? { ...t, spawnedNextTaskId: spawnId } : t)],
          }));
          get().scheduleTaskBeforeDeadline(spawnId);
        }
      }
    }

    // Commitment occurrences roll forward to the next due date.
    if (task.commitmentId && task.commitmentOccurrence) {
      const commitment = get().commitments.find((c) => c.id === task.commitmentId);
      if (commitment) {
        const dayAfter = new Date(task.commitmentOccurrence);
        dayAfter.setDate(dayAfter.getDate() + 1);
        let occurrence = nextCommitmentOccurrence(commitment.cadence, dayAfter);
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);
        while (occurrence < todayStart) {
          const nextDay = new Date(occurrence);
          nextDay.setDate(nextDay.getDate() + 1);
          occurrence = nextCommitmentOccurrence(commitment.cadence, nextDay);
        }
        const occurrenceIso = occurrence.toISOString();
        // One pending occurrence at a time: any uncompleted materialised
        // task (not just this exact occurrence) blocks creating another.
        if (!get().tasks.some((t) => t.commitmentId === commitment.id && !t.completed)) {
          get().createTask({
            title: commitment.title,
            durationMinutes: commitment.estimatedMinutes ?? task.durationMinutes,
            deadline: occurrenceIso,
            recurrence: { kind: "none" },
            project: commitment.project,
            notes: commitment.notes,
            colorIndex: commitment.colorIndex,
            commitmentId: commitment.id,
            commitmentOccurrence: occurrenceIso,
          });
        }
        set((s) => ({
          commitments: s.commitments.map((c) => c.id === commitment.id
            ? { ...c, lastMaterialisedOccurrence: occurrenceIso }
            : c),
        }));
      }
    }
  },

  markEventPromptAsked: (eventId, prompt) =>
    set((s) => ({
      events: s.events.map((event) => event.id !== eventId ? event : prompt === "focus"
        ? { ...event, focusPromptAskedAt: event.focusPromptAskedAt ?? new Date().toISOString() }
        : { ...event, completionPromptAskedAt: event.completionPromptAskedAt ?? new Date().toISOString() }),
    })),

  respondToEventPrompt: (eventId, prompt, response) =>
    set((s) => ({
      events: s.events.map((event) => event.id !== eventId ? event : prompt === "focus"
        ? { ...event, focusPromptResponse: response as "started" | "skipped" | "expired" }
        : { ...event, completionPromptResponse: response as "done" | "not_done" }),
    })),

  updateTask: (id, rawUpdates) => {
    const existing = get().tasks.find((task) => task.id === id);
    if (!existing) return { updated: false, replanned: false, removedBlockIds: [], scheduledMinutes: 0, unscheduledMinutes: 0 };
    const updates = sanitizeTaskInput(rawUpdates);
    // Recurrence day fields anchor on the (possibly new) deadline.
    if (updates.recurrence !== undefined) {
      const anchor = updates.deadline ?? existing.deadline;
      updates.recurrence = normalizeRecurrence(updates.recurrence, anchor ? new Date(anchor) : null);
    }
    const scheduleRelevantChange = !existing.completed && (
      (updates.durationMinutes !== undefined && updates.durationMinutes !== existing.durationMinutes)
      || (updates.deadline !== undefined && updates.deadline !== existing.deadline)
      || ("deadline" in rawUpdates && rawUpdates.deadline === undefined && existing.deadline !== undefined)
      || (updates.focusBlockMinutes !== undefined && updates.focusBlockMinutes !== existing.focusBlockMinutes)
      || (updates.splitPreference !== undefined && updates.splitPreference !== existing.splitPreference)
    );
    const now = new Date();
    // Future Aevia-placed blocks are replanned; user-locked blocks stay.
    const removedBlockIds = scheduleRelevantChange
      ? get().events
          .filter((event) => event.taskId === id && event.origin === "aevia" && !event.locked
            && !event.cancelled && new Date(event.start) >= now)
          .map((event) => event.id)
      : [];
    const removed = new Set(removedBlockIds);
    set((s) => {
      const nextEvents = s.events
        .filter((event) => !removed.has(event.id))
        .map((event) => event.taskId === id ? {
          ...event,
          title: updates.title ?? event.title,
          project: updates.project ?? event.project,
          colorIndex: updates.colorIndex ?? event.colorIndex,
        } : event);
      return {
        tasks: s.tasks.map((task) => task.id === id ? { ...task, ...updates } : task),
        events: nextEvents,
        deletedGoogleEventIds: tombstonesFor(s, nextEvents),
      };
    });
    if (!scheduleRelevantChange) {
      return { updated: true, replanned: false, removedBlockIds, scheduledMinutes: 0, unscheduledMinutes: 0 };
    }
    const task = get().tasks.find((item) => item.id === id)!;
    // Minutes already spent (past blocks) or pinned by the user count
    // toward the new duration; only the remainder is replanned.
    const countedMinutes = get().events
      .filter((event) => event.taskId === id && isBlockingCalendarEvent(event))
      .reduce((sum, event) => sum + event.durationMinutes, 0);
    const beforeIds = new Set(get().events.map((event) => event.id));
    if (task.deadline && new Date(task.deadline) > now) get().scheduleTaskBeforeDeadline(id);
    else if (!task.deadline) get().scheduleUnscheduledTask(id);
    // Trim any over-placement (planner counts future blocks only, so past
    // sessions could otherwise double-count after a shrink).
    let budget = Math.max(0, task.durationMinutes - countedMinutes);
    const additions = get().events
      .filter((event) => event.taskId === id && !beforeIds.has(event.id) && !event.cancelled)
      .sort((a, b) => a.start.localeCompare(b.start));
    const trimIds = new Set<string>();
    let scheduledMinutes = 0;
    for (const block of additions) {
      if (budget <= 0) { trimIds.add(block.id); continue; }
      if (block.durationMinutes > budget) {
        set((s) => ({ events: s.events.map((event) => event.id === block.id ? { ...event, durationMinutes: budget } : event) }));
        scheduledMinutes += budget;
        budget = 0;
      } else {
        scheduledMinutes += block.durationMinutes;
        budget -= block.durationMinutes;
      }
    }
    if (trimIds.size) set((s) => {
      const nextEvents = s.events.filter((event) => !trimIds.has(event.id));
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
    });
    return {
      updated: true,
      replanned: true,
      removedBlockIds,
      scheduledMinutes,
      unscheduledMinutes: Math.max(0, task.durationMinutes - countedMinutes - scheduledMinutes),
    };
  },

  updateTaskDeadline: (id, deadline) => get().updateTask(id, { deadline }),

  removeTask: (id) => {
    const task = get().tasks.find((t) => t.id === id);
    if (!task) return null;
    const events = get().events.filter((e) => e.taskId === id);
    set((s) => {
      const nextEvents = s.events.filter((e) => e.taskId !== id);
      return {
        tasks: s.tasks.filter((t) => t.id !== id),
        events: nextEvents,
        deletedGoogleEventIds: tombstonesFor(s, nextEvents),
        focusSession: s.focusSession?.taskId === id ? { ...s.focusSession, taskId: undefined } : s.focusSession,
      };
    });
    return { task, events };
  },

  restoreTask: (snapshot) => {
    if (get().tasks.some((t) => t.id === snapshot.task.id)) return false;
    const existingEventIds = new Set(get().events.map((e) => e.id));
    const restoredGoogleIds = new Set(snapshot.events.map((e) => e.googleEventId).filter(Boolean) as string[]);
    set((s) => ({
      tasks: [snapshot.task, ...s.tasks],
      events: [...s.events, ...snapshot.events.filter((e) => !existingEventIds.has(e.id))],
      deletedGoogleEventIds: s.deletedGoogleEventIds.filter((id) => !restoredGoogleIds.has(id)),
    }));
    return true;
  },

  scheduleTask: (taskId, dayIndex, startMinutes, baseWeekMs) =>
    (() => {
      let createdEventId: string | undefined;
      set((s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) return s;
      const start = makeIsoAt(dayIndex, startMinutes, baseWeekMs ? new Date(baseWeekMs) : weekStart());
      const alreadyScheduled = s.events
        .filter((event) => event.taskId === taskId && isBlockingCalendarEvent(event))
        .reduce((sum, event) => sum + event.durationMinutes, 0);
      const durationMinutes = Math.min(
        task.durationMinutes - alreadyScheduled,
        MAX_FOCUS_BLOCK_MINUTES
      );
      if (durationMinutes <= 0) return s;
      const usedIds = new Set(s.events.map((item) => item.id));
      createdEventId = nextEntityId("e", usedIds);
      const event: CalendarEvent = {
        id: createdEventId,
        title: task.title,
        start,
        durationMinutes,
        kind: "task",
        project: task.project,
        taskId: task.id,
        colorIndex: task.colorIndex ?? 3,
        origin: "user",
        locked: true,
      };
      return { events: [...s.events, event] };
      });
      return createdEventId;
    })(),

  moveEvent: (eventId, dayIndex, startMinutes, baseWeekMs) =>
    set((s) => {
      const event = s.events.find((item) => item.id === eventId);
      if (!event) return s;
      const start = makeIsoAt(dayIndex, startMinutes, baseWeekMs ? new Date(baseWeekMs) : weekStart());
      const movedEvents = s.events.map((item) =>
          item.id === eventId
            ? {
                ...item,
                start,
                origin: "user" as const,
                locked: item.taskId || item.kind === "lunch" ? true : item.locked,
              }
            : item
        );
      const nextEvents = mergeAdjacentTaskBlocks(movedEvents, eventId);
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
    }),

  unschedule: (eventId) =>
    set((s) => {
      const removed = s.events.find((e) => e.id === eventId);
      return {
        events: s.events.filter((e) => e.id !== eventId),
        deletedGoogleEventIds: removed?.googleEventId
          ? [...new Set([...s.deletedGoogleEventIds, removed.googleEventId])].slice(-1000)
          : s.deletedGoogleEventIds,
      };
    }),

  deleteEvents: (eventIds) => {
    const ids = new Set(eventIds);
    set((s) => ({
      events: s.events.filter((event) => !ids.has(event.id)),
      deletedGoogleEventIds: [...new Set([
        ...s.deletedGoogleEventIds,
        ...s.events.filter((event) => ids.has(event.id) && event.googleEventId).map((event) => event.googleEventId!),
      ])].slice(-1000),
    }));
  },

  setEventsCancelled: (eventIds, cancelled) => {
    const ids = new Set(eventIds);
    set((s) => ({
      events: s.events.map((event) =>
        ids.has(event.id) ? { ...event, cancelled, cancelledByTaskCompletion: undefined } : event
      ),
    }));
  },

  applySuggestion: (taskId, dayIndex, startMinutes, durationMinutes) =>
    set((s) => {
      const task = s.tasks.find((t) => t.id === taskId);
      if (!task) return s;
      const start = makeIsoAt(dayIndex, startMinutes);
      const usedIds = new Set(s.events.map((event) => event.id));
      const event: CalendarEvent = {
        id: nextEntityId("e", usedIds),
        title: task.title,
        start,
        durationMinutes,
        kind: "task",
        project: task.project,
        taskId: task.id,
        colorIndex: task.colorIndex ?? 3,
        origin: "aevia",
      };
      return { events: [...s.events, event] };
    }),
  planWeek: (baseWeekMs) => {
    const now = new Date();
    const targetWeek = baseWeekMs
      ? weekStart(new Date(baseWeekMs))
      : planningWeekStart(now);
    const targetWeekEnd = addDays(targetWeek, 7);
    get().ensureLunchEvents(targetWeek.getTime());
    const { tasks, events, plannerPreferences } = get();
    const completedTaskIds = new Set(
      tasks.filter((task) => task.completed).map((task) => task.id)
    );
    const shouldReplan = (event: CalendarEvent) => {
      if (event.kind !== "task" || !event.taskId) return false;
      if (
        event.cancelled ||
        completedTaskIds.has(event.taskId) ||
        event.locked ||
        event.origin === "user"
      ) {
        return false;
      }
      const start = new Date(event.start);
      return start >= targetWeek && start < targetWeekEnd && start >= now;
    };
    const managedEvents = events.filter(shouldReplan);
    const stableEvents = events.filter((event) => !shouldReplan(event));
    const plan = buildPlan(
      tasks,
      stableEvents,
      plannerPreferences,
      now,
      targetWeek
    );
    const unscheduledIds = new Set(plan.unscheduled);
    const fallbackEvents = managedEvents.filter(
      (event) => event.taskId && unscheduledIds.has(event.taskId)
    );
    const acceptedBlocks = plan.blocks.filter(
      (block) => !unscheduledIds.has(block.task.id)
    );
    set((s) => {
      const usedIds = new Set(s.events.map((event) => event.id));
      const nextEvents = [
        ...stableEvents,
        ...fallbackEvents,
        ...acceptedBlocks.map((block) => ({
          id: nextEntityId("e", usedIds),
          title: block.task.title,
          start: block.start,
          durationMinutes: block.durationMinutes,
          kind: "task" as const,
          project: block.task.project,
          taskId: block.task.id,
          colorIndex: block.task.colorIndex ?? 3,
          origin: "aevia" as const,
        })),
      ];
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(s, nextEvents) };
    });
    return {
      scheduledTaskCount: new Set(acceptedBlocks.map((block) => block.task.id)).size,
      scheduledMinutes: acceptedBlocks.reduce((sum, block) => sum + block.durationMinutes, 0),
      unscheduled: plan.unscheduled,
      unscheduledMinutesByTask: plan.unscheduledMinutesByTask,
      late: plan.late,
      lateMinutesByTask: plan.lateMinutesByTask,
    };
  },
  applyPlanPreview: (baseWeekMs, proposedBlocks) => {
    const now = new Date();
    const targetWeek = weekStart(new Date(baseWeekMs));
    const targetWeekEnd = addDays(targetWeek, 7);
    const { tasks, events, plannerPreferences } = get();
    const completedTaskIds = new Set(tasks.filter((task) => task.completed).map((task) => task.id));
    const isManagedEvent = (event: CalendarEvent) => {
      if (event.kind !== "task" || !event.taskId || event.cancelled || completedTaskIds.has(event.taskId) || event.locked || event.origin === "user") return false;
      const start = new Date(event.start);
      return start >= targetWeek && start < targetWeekEnd && start >= now;
    };
    const managedEvents = events.filter(isManagedEvent);
    const stableEvents = events.filter((event) => !isManagedEvent(event));
    const plan = buildPlan(tasks, stableEvents, plannerPreferences, now, targetWeek);
    const unscheduledIds = new Set(plan.unscheduled);
    const currentBlocks = plan.blocks
      .filter((block) => !unscheduledIds.has(block.task.id))
      .map((block) => ({ taskId: block.task.id, start: block.start, durationMinutes: block.durationMinutes }));
    if (JSON.stringify(currentBlocks) !== JSON.stringify(proposedBlocks)) return false;

    const fallbackEvents = managedEvents.filter((event) => event.taskId && unscheduledIds.has(event.taskId));
    set((state) => {
      const usedIds = new Set(state.events.map((event) => event.id));
      const nextEvents = [
        ...stableEvents,
        ...fallbackEvents,
        ...plan.blocks.filter((block) => !unscheduledIds.has(block.task.id)).map((block) => ({
          id: nextEntityId("e", usedIds),
          title: block.task.title,
          start: block.start,
          durationMinutes: block.durationMinutes,
          kind: "task" as const,
          project: block.task.project,
          taskId: block.task.id,
          colorIndex: block.task.colorIndex ?? 3,
          origin: "aevia" as const,
        })),
      ];
      return { events: nextEvents, deletedGoogleEventIds: tombstonesFor(state, nextEvents) };
    });
    return true;
  },
  scheduleUnscheduledTask: (taskId) => {
    const now = new Date();
    const task = get().tasks.find((item) => item.id === taskId && !item.completed);
    if (!task) return { scheduled: false, scheduledMinutes: 0, unscheduledMinutes: 0, lateMinutes: 0, placedBlocks: [] };

    const targetWeek = planningWeekStart(now);
    get().ensureLunchEvents(targetWeek.getTime());
    const { events, plannerPreferences } = get();
    const plan = buildPlan([task], events, plannerPreferences, now, targetWeek);
    if (plan.blocks.length === 0) {
      const already = events.filter((e) => e.taskId === taskId && !e.cancelled && new Date(e.start) >= now)
        .reduce((sum, e) => sum + e.durationMinutes, 0);
      return { scheduled: false, scheduledMinutes: 0, unscheduledMinutes: plan.unscheduledMinutesByTask[taskId] ?? Math.max(0, task.durationMinutes - already), lateMinutes: plan.lateMinutesByTask[taskId] ?? 0, placedBlocks: [] };
    }

    const usedIds = new Set(events.map((event) => event.id));
    const additions: CalendarEvent[] = plan.blocks.map((block) => ({
      id: nextEntityId("e", usedIds),
      title: block.task.title,
      start: block.start,
      durationMinutes: block.durationMinutes,
      kind: "task",
      project: block.task.project,
      taskId: block.task.id,
      colorIndex: block.task.colorIndex ?? 3,
      origin: "aevia",
    }));
    set((state) => ({ events: [...state.events, ...additions] }));
    const scheduledMinutes = additions.reduce((sum, event) => sum + event.durationMinutes, 0);
    const already = events.filter((e) => e.taskId === taskId && !e.cancelled && new Date(e.start) >= now)
      .reduce((sum, e) => sum + e.durationMinutes, 0);
    return {
      scheduled: scheduledMinutes > 0,
      scheduledMinutes,
      unscheduledMinutes: Math.max(0, task.durationMinutes - already - scheduledMinutes),
      lateMinutes: plan.lateMinutesByTask[taskId] ?? 0,
      placedBlocks: additions.map((e) => ({ id: e.id, start: e.start, durationMinutes: e.durationMinutes })),
    };
  },
}), {
  name: "aevia-plan-store",
  storage: createJSONStorage(() => accountScopedStorage),
  skipHydration: true,
  merge: (persistedState, currentState) => migratePersistedWorkspace(persistedState as Partial<State>, currentState),
  partialize: (state) => {
    const persisted: Partial<State> = { ...state };
    delete persisted.focusModeOpen;
    return persisted as State;
  },
}));
