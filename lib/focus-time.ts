export type FocusSessionKind = "focus" | "break";
export type FocusSessionStatus = "running" | "paused" | "completed" | "ended";

export type FocusSession = {
  id: string;
  kind: FocusSessionKind;
  taskId?: string;
  taskTitle?: string;
  durationMinutes: number;
  startedAt: number;
  status: FocusSessionStatus;
  targetEndAt: number | null;
  lastResumedAt: number | null;
  remainingMs: number | null;
  focusedMs: number;
  endedAt?: number;
};

export type CapturedDistraction = {
  id: string;
  text: string;
  createdAt: number;
  category?: "task" | "note" | "idea" | "thought";
  sessionId?: string;
  taskId?: string;
  status: "unprocessed" | "later" | "converted" | "dismissed";
  convertedTaskId?: string;
};

export function recordFocusSession(history: FocusSession[], session: FocusSession): FocusSession[] {
  return [session, ...history.filter((item) => item.id !== session.id)];
}

/**
 * Log a finished focus session's time against its task (helpfulness
 * loop, 30 Dec 2026): before this, completing a session recorded the
 * session itself but the task never showed a minute of it. Pure and
 * total-preserving — callers must invoke it exactly once per session,
 * at the running/paused → completed/ended transition (the store's
 * transition guards make repeat calls unreachable). Break sessions,
 * taskless sessions and zero-time sessions are no-ops, as are tasks
 * that no longer exist. Returns the original array when nothing
 * changed so zustand subscribers are not churned.
 */
export function logFocusTimeToTasks<T extends { id: string; focusedMs?: number }>(
  tasks: T[],
  session: FocusSession,
): T[] {
  if (session.kind !== "focus" || !session.taskId || session.focusedMs <= 0) return tasks;
  let changed = false;
  const next = tasks.map((task) => {
    if (task.id !== session.taskId) return task;
    changed = true;
    return { ...task, focusedMs: (task.focusedMs ?? 0) + session.focusedMs };
  });
  return changed ? next : tasks;
}

export function remainingMilliseconds(session: FocusSession, now = Date.now()): number {
  if (session.status === "paused") return Math.max(0, session.remainingMs ?? 0);
  if (session.status !== "running" || session.targetEndAt === null) return 0;
  return Math.max(0, session.targetEndAt - now);
}

export function focusedMilliseconds(session: FocusSession, now = Date.now()): number {
  if (session.kind !== "focus") return 0;
  if (session.status !== "running" || session.lastResumedAt === null) {
    return Math.min(session.durationMinutes * 60_000, Math.max(0, session.focusedMs));
  }
  const stopAt = Math.min(now, session.targetEndAt ?? now);
  const liveElapsed = Math.max(0, stopAt - session.lastResumedAt);
  return Math.min(session.durationMinutes * 60_000, Math.max(0, session.focusedMs + liveElapsed));
}

export function pauseFocusSession(session: FocusSession, now = Date.now()): FocusSession {
  if (session.status !== "running") return session;
  return {
    ...session,
    status: "paused",
    remainingMs: remainingMilliseconds(session, now),
    focusedMs: focusedMilliseconds(session, now),
    lastResumedAt: null,
    targetEndAt: null,
  };
}

export function resumeFocusSession(session: FocusSession, now = Date.now()): FocusSession {
  if (session.status !== "paused") return session;
  const remainingMs = Math.max(0, session.remainingMs ?? 0);
  return {
    ...session,
    status: "running",
    remainingMs: null,
    lastResumedAt: now,
    targetEndAt: now + remainingMs,
  };
}

export function completeFocusSession(session: FocusSession, now = Date.now(), allowEarly = false): FocusSession {
  if (session.status !== "running" && session.status !== "paused") return session;
  if (!allowEarly && session.status === "running" && remainingMilliseconds(session, now) > 0) return session;
  if (!allowEarly && session.status === "paused" && (session.remainingMs ?? 0) > 0) return session;
  const completedAt = allowEarly ? now : (session.targetEndAt ?? now);
  return {
    ...session,
    status: "completed",
    focusedMs: session.kind === "focus" ? focusedMilliseconds(session, completedAt) : 0,
    remainingMs: 0,
    lastResumedAt: null,
    targetEndAt: null,
    endedAt: completedAt,
  };
}

export function endFocusSession(session: FocusSession, now = Date.now()): FocusSession {
  if (session.status !== "running" && session.status !== "paused") return session;
  return {
    ...session,
    status: "ended",
    focusedMs: session.kind === "focus" ? focusedMilliseconds(session, now) : 0,
    remainingMs: 0,
    lastResumedAt: null,
    targetEndAt: null,
    endedAt: now,
  };
}

/** Deadline-based expiry (item 15): a running session expires at
 *  targetEndAt whether or not any focus widget is mounted. Watchers
 *  schedule one timeout for this delay instead of polling a widget. */
export function expiryDelayMs(session: FocusSession | null, now = Date.now()): number | null {
  if (!session || session.status !== "running" || session.targetEndAt === null) return null;
  return Math.max(0, session.targetEndAt - now);
}

export function isExpired(session: FocusSession | null, now = Date.now()): boolean {
  return expiryDelayMs(session, now) === 0;
}

export type PersistedFocusPeek = { id: string; status: string } | null;

/**
 * Peek at the focus session inside a raw persisted-store value
 * (account-envelope `{__aeviaOwner, value}` wrapping the zustand
 * `{state, version}` JSON, or the legacy unwrapped payload). Returns
 * null when unparseable/absent — callers fail safe (no rehydrate while
 * a local session is live). Shared by the focus overlay and widget so
 * cross-tab adoption rules cannot drift apart.
 */
export function peekPersistedFocusSession(raw: string | null): PersistedFocusPeek {
  if (!raw) return null;
  try {
    let payload: unknown = JSON.parse(raw);
    if (
      payload && typeof payload === "object" &&
      typeof (payload as { value?: unknown }).value === "string"
    ) {
      payload = JSON.parse((payload as { value: string }).value);
    }
    const session = (payload as { state?: { focusSession?: unknown } })?.state?.focusSession;
    if (!session || typeof session !== "object") return null;
    const { id, status } = session as { id?: unknown; status?: unknown };
    return typeof id === "string" && typeof status === "string" ? { id, status } : null;
  } catch { return null; }
}
