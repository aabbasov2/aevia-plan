// Consent-first, no-PII analytics (Patch 2A, Plausible EU).
// Per-event prop allowlist: unknown/PII-shaped keys are dropped, never sent.
// Nothing loads or sends before consent; withdraw stops sends immediately.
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
const CONSENT_VERSION = "1";
export function analyticsConsent(): "granted" | "denied" | null {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (raw === "granted" || raw === "denied") return raw; // legacy unversioned
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed?.v === CONSENT_VERSION && (parsed.value === "granted" || parsed.value === "denied") ? parsed.value : null;
  } catch { return null; }
}
export function setAnalyticsConsent(v: "granted" | "denied") {
  try { localStorage.setItem(CONSENT_KEY, JSON.stringify({ v: CONSENT_VERSION, value: v })); if (v === "denied") { localStorage.setItem("plausible_ignore", "true"); queue.length = 0; } else localStorage.removeItem("plausible_ignore"); } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("aevia-consent"));
}
export function withdrawAnalyticsConsent() {
  setAnalyticsConsent("denied");
  queue.length = 0;
  try { localStorage.removeItem("aevia-analytics-id"); } catch { /* ignore */ }
}
export function clearAnalyticsOnDeletion() {
  queue.length = 0;
  try { localStorage.removeItem(CONSENT_KEY); localStorage.removeItem("aevia-analytics-id"); } catch { /* ignore */ }
}
export function sanitizeProps(event: AnalyticsEvent, props: Record<string, string | number | boolean> = {}) {
  const allowed = new Set(EVENT_PROPS[event] ?? []);
  return Object.fromEntries(Object.entries(props).filter(([k, v]) =>
    allowed.has(k) && ["string", "number", "boolean"].includes(typeof v) && String(v).length <= 32));
}
type Queued = { event: AnalyticsEvent; props: Record<string, string | number | boolean> };
const queue: Queued[] = [];
function sessionId(): string {
  try {
    let id = sessionStorage.getItem("aevia-session-id");
    if (!id) { id = crypto.randomUUID(); sessionStorage.setItem("aevia-session-id", id); }
    return id;
  } catch { return "00000000-0000-4000-8000-000000000000"; }
}
export function track(event: AnalyticsEvent, props: Record<string, string | number | boolean> = {}) {
  if (typeof window === "undefined" || analyticsConsent() !== "granted") return;
  const item = { event, props: sanitizeProps(event, props) };
  // First-party mirror (same consent gate) so funnel/retention/session
  // aggregates exist even if Plausible env is unset. Allowlisted props only.
  try {
    void fetch("/api/analytics/event", {
      method: "POST", keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: item.event, props: item.props, sessionId: sessionId() }),
    }).catch(() => {});
  } catch { /* analytics never blocks product */ }
  const w = window as unknown as { plausible?: (e: string, o?: unknown) => void };
  if (!w.plausible) { if (queue.length < 50) queue.push(item); return; } // until script loads
  for (const q of queue.splice(0)) w.plausible(q.event, { props: q.props });
  w.plausible(item.event, { props: item.props });
}
/** d7_return: once-only, bucketed. Returns bucket or null. Storage injectable for tests. */
export function d7Bucket(signupAtMs: number, nowMs: number): string | null {
  const days = Math.floor((nowMs - signupAtMs) / 86_400_000);
  if (days < 7) return null;
  return days === 7 ? "7" : days <= 14 ? "8-14" : "15+";
}
export function maybeTrackD7(signupAtMs: number | null, nowMs = Date.now()) {
  if (!signupAtMs) return;
  const bucket = d7Bucket(signupAtMs, nowMs);
  if (!bucket) return;
  try {
    if (localStorage.getItem("aevia-d7-sent")) return;
    localStorage.setItem("aevia-d7-sent", "1");
  } catch { return; }
  track("d7_return", { days_since_signup: bucket });
}
