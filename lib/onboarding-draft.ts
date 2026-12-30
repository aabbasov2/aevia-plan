// Onboarding draft persistence (inventory item 12, 30 Dec 2026).
//
// Bugs fixed here:
// 1. Draft wiped on mount: the save effect ran with default state before
//    the async restore (intent lookup awaits getUser) read localStorage,
//    overwriting the saved draft with defaults; restore then read the
//    defaults back. Cross-device it was always lost; same-device too
//    whenever the intent lookup was slow. Fix: never save before the
//    restore attempt has finished (hydrated flag), and read the draft
//    synchronously before any await.
// 2. Cross-account leak: the draft key was unscoped, so account B on a
//    shared device restored (and could apply) account A's task/deadline.
//    Fix: key is bound to the user id; the legacy unscoped draft is
//    deleted unread — its owner cannot be proven, and leaking another
//    account's task title is worse than losing one draft.
// 3. Restore overwriting edits: fields the user touched while restore
//    was in flight must win over the restored draft/intent. Fix:
//    mergeRestore only fills fields still at their initial value.
// 4. Two tabs both Apply: appliedRef is per-tab. Fix: a synchronous
//    localStorage apply marker (user + task fingerprint) checked and
//    set before creating anything, so the second tab sees it.

export const LEGACY_DRAFT_KEY = "aevia-onboarding-draft";
export const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function draftKey(userId: string): string {
  return `${LEGACY_DRAFT_KEY}:${userId}`;
}

export function applyMarkerKey(userId: string): string {
  return `${LEGACY_DRAFT_KEY}:applied:${userId}`;
}

export type OnboardingDraft = {
  step: number;
  task: string;
  hours: number;
  deadline: string;
  deadlineTime: string;
  strategy: string;
  start: string;
  end: string;
  plan: string;
  lunchEnabled: boolean;
  sleepStart: string;
  sleepEnd: string;
  weekIntent: string;
  sessionMinutes: number;
  savedAt: number;
};

const STRATEGIES = ["balanced", "light", "deadline"];
const PLANS = ["free", "student", "plus"];
const WEEK_INTENTS = ["work-study", "study-first", "life-full"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function str(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

/** Parse + validate a stored draft. Returns null for missing, corrupt,
 *  expired, or future-dated drafts (clock skew tolerance 5 minutes). */
export function parseDraft(raw: string | null, now = Date.now()): OnboardingDraft | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return parseDraftValue(parsed, now);
}

/** Same validation for the cross-device copy in user_metadata
 *  (onboarding_draft), which arrives already parsed. */
export function parseDraftValue(parsed: unknown, now = Date.now()): OnboardingDraft | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const r = parsed as Record<string, unknown>;
  const savedAt = typeof r.savedAt === "number" ? r.savedAt : 0;
  if (!savedAt || now - savedAt > DRAFT_TTL_MS || savedAt - now > 5 * 60_000) return null;
  const hours = typeof r.hours === "number" && Number.isFinite(r.hours)
    ? Math.min(40, Math.max(0.25, r.hours))
    : 5;
  return {
    step: r.step === 1 || r.step === 2 ? r.step : 0,
    task: str(r.task, "").slice(0, 300),
    hours,
    deadline: typeof r.deadline === "string" && DATE.test(r.deadline) ? r.deadline : "",
    deadlineTime: typeof r.deadlineTime === "string" && TIME.test(r.deadlineTime) ? r.deadlineTime : "17:00",
    strategy: STRATEGIES.includes(r.strategy as string) ? (r.strategy as string) : "balanced",
    start: typeof r.start === "string" && TIME.test(r.start) ? r.start : "09:00",
    end: typeof r.end === "string" && TIME.test(r.end) ? r.end : "20:00",
    plan: PLANS.includes(r.plan as string) ? (r.plan as string) : "student",
    lunchEnabled: typeof r.lunchEnabled === "boolean" ? r.lunchEnabled : true,
    sleepStart: typeof r.sleepStart === "string" && TIME.test(r.sleepStart) ? r.sleepStart : "",
    sleepEnd: typeof r.sleepEnd === "string" && TIME.test(r.sleepEnd) ? r.sleepEnd : "",
    weekIntent: WEEK_INTENTS.includes(r.weekIntent as string) ? (r.weekIntent as string) : "work-study",
    sessionMinutes: typeof r.sessionMinutes === "number" && Number.isFinite(r.sessionMinutes)
      ? Math.min(180, Math.max(15, Math.round(r.sessionMinutes)))
      : 60,
    savedAt,
  };
}

/**
 * Merge a restored draft into current form state without overwriting
 * edits: a field is taken from the draft only if it still holds its
 * initial (untouched) value. `step` always restores (navigation, not an
 * edit) unless the user already moved past step 0 themselves.
 */
export function mergeRestore<T extends Record<string, unknown>>(
  current: T,
  initial: T,
  draft: Partial<T>,
): T {
  const merged = { ...current };
  for (const key of Object.keys(draft) as (keyof T)[]) {
    if (draft[key] === undefined) continue;
    if (key === "step") {
      if (current[key] === initial[key]) merged[key] = draft[key] as T[keyof T];
      continue;
    }
    if (current[key] === initial[key]) merged[key] = draft[key] as T[keyof T];
  }
  return merged;
}

/** Fingerprint for the cross-tab Apply marker: same user re-applying the
 *  same first task within the TTL is a duplicate, whatever tab it is in. */
export function applyFingerprint(taskTitle: string, durationMinutes: number, deadline?: string): string {
  return `${taskTitle.trim().toLowerCase()}|${durationMinutes}|${deadline ?? ""}`;
}

export function parseApplyMarker(
  raw: string | null,
  fingerprint: string,
  now = Date.now(),
): boolean {
  if (!raw) return false;
  try {
    const marker = JSON.parse(raw) as { fingerprint?: unknown; at?: unknown };
    return marker.fingerprint === fingerprint
      && typeof marker.at === "number"
      && now - marker.at <= DRAFT_TTL_MS;
  } catch {
    return false;
  }
}
