// Consent-first, first-party-only analytics (Supabase product_events).
// Decision 2026-12-30: Plausible is dropped — no third-party script is
// loaded in any code path, regardless of NEXT_PUBLIC_PLAUSIBLE_DOMAIN.
// Per-event prop allowlist with enum/range value validation: unknown or
// PII-shaped keys AND values are dropped, never sent.
// Nothing is stored or sent before Accept; Reject/withdraw clears every
// analytics key (the consent record itself is kept so the choice is
// honoured) and stops sends immediately. The server endpoint additionally
// requires a signed consent cookie minted by /api/analytics/consent.
export const ANALYTICS_EVENTS = [
  "signup_started", "signup_completed", "intent_carried", "first_task_created",
  "capacity_set", "first_plan_previewed", "first_plan_applied", "first_block_seen",
  "ai_proposal_accepted", "ai_proposal_rejected", "disruption_replan_applied", "d7_return",
  "session_time", "checkout_started", "checkout_completed", "plan_upgraded",
  "task_completed", "focus_session_completed", "calendar_connected",
] as const;
export type AnalyticsEvent = typeof ANALYTICS_EVENTS[number];
export const EVENT_PROPS: Record<AnalyticsEvent, readonly string[]> = {
  signup_started: [], signup_completed: ["method"], intent_carried: ["source", "has_deadline"],
  first_task_created: ["placed", "has_deadline"], capacity_set: ["skipped", "lunch_enabled"],
  first_plan_previewed: ["blocks", "still_needs_time"], first_plan_applied: ["blocks"],
  first_block_seen: [], ai_proposal_accepted: ["surface"], ai_proposal_rejected: ["surface"],
  disruption_replan_applied: [], d7_return: ["days_since_signup"],
  session_time: ["active_minutes"], checkout_started: ["plan", "interval"],
  checkout_completed: ["plan", "interval"], plan_upgraded: ["plan"],
  task_completed: [], focus_session_completed: ["minutes_bucket"],
  calendar_connected: ["provider"],
};
export const CONSENT_KEY = "aevia-analytics-consent";
// v2 (2026-12-30): record carries timestamp + policy version for GDPR
// accountability. v1/legacy unversioned values are NOT honoured — the
// banner re-asks once, because the processor set changed (Plausible out).
export const CONSENT_VERSION = "2";
export const CONSENT_POLICY_VERSION = "2026-12-30";
export type ConsentRecord = {
  v: typeof CONSENT_VERSION;
  value: "granted" | "denied";
  ts: string;
  policy: string;
};
// Consent expires: a record is honoured only for the current policy
// version and for 12 months from when it was given. Older or
// policy-mismatched records re-ask (banner shows again); a future-dated
// record (beyond clock-skew tolerance) is not honoured either.
export const CONSENT_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;
export function consentRecord(nowMs: number = Date.now()): ConsentRecord | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (
      parsed?.v === CONSENT_VERSION &&
      (parsed.value === "granted" || parsed.value === "denied") &&
      typeof parsed.ts === "string" && !Number.isNaN(Date.parse(parsed.ts)) &&
      parsed.policy === CONSENT_POLICY_VERSION
    ) {
      const ageMs = nowMs - Date.parse(parsed.ts);
      if (ageMs >= -300_000 && ageMs <= CONSENT_MAX_AGE_MS) return parsed as ConsentRecord;
    }
    return null;
  } catch { return null; }
}
export function analyticsConsent(nowMs: number = Date.now()): "granted" | "denied" | null {
  return consentRecord(nowMs)?.value ?? null;
}
// Every non-essential analytics key ever written, incl. legacy Plausible
// and activation flags written by Today (app/today/page.tsx). Withdrawal
// and deletion clear all of them so the next account on a shared browser
// inherits nothing.
export const ANALYTICS_LOCAL_KEYS = [
  "aevia-analytics-id", "aevia-first-seen-at", "aevia-first-block-seen",
  "aevia-d7-sent", "plausible_ignore", "aevia-first-task-created",
] as const;
export const ANALYTICS_SESSION_KEYS = ["aevia-session-id", "aevia-checkout-dedupe"] as const;
function clearAnalyticsStorage(includeConsentRecord: boolean) {
  try {
    for (const key of ANALYTICS_LOCAL_KEYS) localStorage.removeItem(key);
    if (includeConsentRecord) localStorage.removeItem(CONSENT_KEY);
  } catch { /* ignore */ }
  try {
    for (const key of ANALYTICS_SESSION_KEYS) sessionStorage.removeItem(key);
  } catch { /* ignore */ }
}
// Consent-cookie sync: the server only stores events carrying the signed
// cookie minted here. Tracked so an event fired right after Accept waits
// for the mint instead of racing it and being dropped. Mints are
// SERIALIZED through one chain (wave-3): Accept→Reject in quick
// succession previously fired two POSTs whose responses could land out
// of order, leaving the server cookie at the opposite of the local
// choice. Chained, the last local choice is the last write the server
// applies.
let consentSync: Promise<void> | null = null;
function syncConsentCookie(value: "granted" | "denied"): Promise<void> {
  if (typeof window === "undefined" || typeof fetch === "undefined") return Promise.resolve();
  const previous = consentSync ?? Promise.resolve();
  consentSync = previous.then(() =>
    fetch("/api/analytics/consent", {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value, v: CONSENT_VERSION, policy: CONSENT_POLICY_VERSION }),
    }).then(() => undefined).catch(() => undefined),
  );
  return consentSync;
}
/** Deliberately a no-op. The signed consent cookie is minted/extended
 * only on Accept or a consent change (setAnalyticsConsent), never
 * re-minted on page load — re-minting would silently extend consent
 * past its 12-month expiry and defeat the yearly re-ask. If the cookie
 * is gone but the local record is still valid, events simply are not
 * stored server-side until the user next changes their choice or the
 * record expires and the banner re-asks. */
export function ensureConsentCookie() { /* see above: no load-time re-mint */ }
export function setAnalyticsConsent(v: "granted" | "denied") {
  const record: ConsentRecord = {
    v: CONSENT_VERSION, value: v,
    ts: new Date().toISOString(), policy: CONSENT_POLICY_VERSION,
  };
  try { localStorage.setItem(CONSENT_KEY, JSON.stringify(record)); } catch { /* ignore */ }
  if (v === "denied") clearAnalyticsStorage(false);
  void syncConsentCookie(v);
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aevia-consent"));
}
export function withdrawAnalyticsConsent() {
  setAnalyticsConsent("denied");
}
export function clearAnalyticsOnDeletion() {
  clearAnalyticsStorage(true);
  void syncConsentCookie("denied");
  // Notify the mounted banner/session timer so a shared browser does not
  // keep a stale "granted" state for the next account.
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aevia-consent"));
}
// Value-level validation: a crafted request cannot smuggle free text
// (incl. truncated PII) through an allowlisted key.
const STRING_ENUMS: Record<string, readonly string[]> = {
  method: ["email", "google"],
  source: ["trial", "signup"],
  placed: ["full", "partial", "none"],
  surface: ["command", "disruption", "today", "focus", "calendar"],
  plan: ["free", "plus", "student"],
  interval: ["monthly", "yearly", "semester"],
  provider: ["google"],
  days_since_signup: ["7", "8-14", "15+"],
};
const BOOLEAN_PROPS = new Set(["has_deadline", "skipped", "lunch_enabled", "still_needs_time"]);
const NUMBER_RANGES: Record<string, [number, number]> = {
  blocks: [0, 200],
  active_minutes: [1, 24 * 60],
};
function validPropValue(key: string, value: string | number | boolean): boolean {
  if (BOOLEAN_PROPS.has(key)) return typeof value === "boolean";
  const range = NUMBER_RANGES[key];
  if (range) return typeof value === "number" && Number.isFinite(value) && value >= range[0] && value <= range[1];
  if (key === "minutes_bucket") return typeof value === "string" && /^[0-9]{1,3}(-[0-9]{1,3}|\+)?$/.test(value);
  const allowed = STRING_ENUMS[key];
  return Boolean(allowed) && typeof value === "string" && allowed.includes(value);
}
export function sanitizeProps(event: AnalyticsEvent, props: Record<string, string | number | boolean> = {}) {
  const allowed = new Set(EVENT_PROPS[event] ?? []);
  return Object.fromEntries(Object.entries(props).filter(([k, v]) =>
    allowed.has(k) && validPropValue(k, v)));
}
function sessionId(): string {
  try {
    let id = sessionStorage.getItem("aevia-session-id");
    if (!id) { id = crypto.randomUUID(); sessionStorage.setItem("aevia-session-id", id); }
    return id;
  } catch { return "00000000-0000-4000-8000-000000000000"; }
}
// Once-guards enforced inside track() so EVERY call site inherits them
// (wave-3): first_task_created is an activation milestone — firing it on
// every task creation (CreateTaskModal, onboarding, command panel)
// inflates the funnel; it sends once per browser profile until
// analytics storage is cleared (withdraw/delete clears the flag via
// ANALYTICS_LOCAL_KEYS). checkout_completed / plan_upgraded dedupe on
// event+props within the browser session, so a status-effect re-run or
// a remount cannot double-count one purchase.
const FIRST_TASK_CREATED_KEY = "aevia-first-task-created";
const CHECKOUT_DEDUPE_KEY = "aevia-checkout-dedupe";
function claimFirstTaskCreated(): boolean {
  try {
    if (localStorage.getItem(FIRST_TASK_CREATED_KEY)) return false;
    localStorage.setItem(FIRST_TASK_CREATED_KEY, "1");
    return true;
  } catch { return true; }
}
function claimCheckoutEvent(signature: string): boolean {
  try {
    const raw = sessionStorage.getItem(CHECKOUT_DEDUPE_KEY);
    const seen = new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
    if (seen.has(signature)) return false;
    seen.add(signature);
    sessionStorage.setItem(CHECKOUT_DEDUPE_KEY, JSON.stringify([...seen]));
    return true;
  } catch { return true; }
}

export function track(event: AnalyticsEvent, props: Record<string, string | number | boolean> = {}) {
  if (typeof window === "undefined" || analyticsConsent() !== "granted") return;
  const cleanProps = sanitizeProps(event, props);
  if (event === "first_task_created" && !claimFirstTaskCreated()) return;
  if (
    (event === "checkout_completed" || event === "plan_upgraded") &&
    !claimCheckoutEvent(`${event}:${JSON.stringify(cleanProps)}`)
  ) return;
  const body = JSON.stringify({
    event, props: cleanProps, sessionId: sessionId(),
  });
  const send = () => {
    // Re-check at send time: withdrawal between queue and send wins.
    if (analyticsConsent() !== "granted") return;
    try {
      void fetch("/api/analytics/event", {
        method: "POST", keepalive: true,
        headers: { "Content-Type": "application/json" },
        body,
      }).catch(() => {});
    } catch { /* analytics never blocks product */ }
  };
  if (consentSync) void consentSync.then(send);
  else send();
}
/**
 * D7 anchor (wave-2 QA P2 residual): d7_return must be anchored to the
 * account's signup time (Supabase auth user.created_at), NOT to a
 * localStorage first-seen timestamp — first-seen resets per browser /
 * per storage clear and drifts the retention metric by days. Parses
 * the ISO timestamp defensively: anything unparseable, non-positive or
 * future-dated yields null (no D7 event) rather than a bogus bucket.
 */
export function signupAnchorMs(
  createdAt: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!createdAt) return null;
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms) || ms <= 0 || ms > nowMs) return null;
  return ms;
}
/** d7_return: once-only, bucketed. Returns bucket or null. */
export function d7Bucket(signupAtMs: number, nowMs: number): string | null {
  const days = Math.floor((nowMs - signupAtMs) / 86_400_000);
  if (days < 7) return null;
  return days === 7 ? "7" : days <= 14 ? "8-14" : "15+";
}
export function maybeTrackD7(signupAtMs: number | null, nowMs = Date.now()) {
  if (!signupAtMs) return;
  // Consent first: never write the once-flag (non-essential storage)
  // before Accept, and never burn the event for a later grant.
  if (analyticsConsent() !== "granted") return;
  const bucket = d7Bucket(signupAtMs, nowMs);
  if (!bucket) return;
  try {
    if (localStorage.getItem("aevia-d7-sent")) return;
    localStorage.setItem("aevia-d7-sent", "1");
  } catch { return; }
  track("d7_return", { days_since_signup: bucket });
}

/** minutes_bucket prop for focus_session_completed (enum-validated above). */
export function minutesBucket(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 10) return "0-9";
  if (m < 25) return "10-24";
  if (m < 50) return "25-49";
  if (m < 90) return "50-89";
  return "90+";
}

/**
 * Transition detection for the emitters that had no call site
 * (task_completed / focus_session_completed, inventory item 19).
 * Pure + unit-tested; the consent-gated watcher lives in
 * components/privacy/AnalyticsConsent.tsx. Bulk flips (cloud-sync
 * replacing the workspace) return [] so hydration never fabricates
 * completions.
 */
export function newlyCompletedIds(
  previous: ReadonlySet<string>,
  current: Iterable<string>,
  maxBatch = 3,
): string[] {
  const fresh = [...current].filter((id) => !previous.has(id));
  return fresh.length <= maxBatch ? fresh : [];
}

/**
 * Baseline fabrication guard (QA P2, hardened wave-3): a fixed 3s
 * baseline emitted completions as "completed now" when cloud sync / an
 * account switch landed after it with 1–3 already-completed tasks. The
 * earlier guard only suppressed replacements that REMOVED ids or
 * hydrated from empty — a cloud merge that ADDED already-completed
 * tasks into a non-empty workspace still fabricated them.
 *
 * Rule now: emit ONLY an observed transition — an id that was present
 * and uncompleted in the previous snapshot and is completed in the
 * next. A completed id that appears from nowhere (cloud load, account
 * switch, merge) is never an observed completion: it re-baselines
 * silently. Bulk observed flips (>3 in one write) are also dropped, as
 * before.
 */
export function completionEmission(input: {
  previousAllIds: ReadonlySet<string>;
  nextAllIds: ReadonlySet<string>;
  previousCompletedIds: ReadonlySet<string>;
  nextCompletedIds: ReadonlySet<string>;
}): { emit: string[]; rebaseline: boolean } {
  const observed = [...input.nextCompletedIds].filter(
    (id) => input.previousAllIds.has(id) && !input.previousCompletedIds.has(id),
  );
  const unobservedFresh = [...input.nextCompletedIds].some(
    (id) => !input.previousAllIds.has(id),
  );
  if (observed.length === 0) return { emit: [], rebaseline: unobservedFresh };
  if (observed.length > 3) return { emit: [], rebaseline: true };
  return { emit: observed, rebaseline: unobservedFresh };
}

/** Map a billing checkout choice to allowlisted analytics props. */
export function checkoutAnalyticsProps(
  choice: string,
): { plan: string; interval: string } | null {
  switch (choice) {
    case "plus_monthly": return { plan: "plus", interval: "monthly" };
    case "plus_yearly": return { plan: "plus", interval: "yearly" };
    case "student": return { plan: "student", interval: "semester" };
    default: return null;
  }
}
