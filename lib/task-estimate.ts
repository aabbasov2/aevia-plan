export type TaskEstimate = {
  title: string; durationMinutes: number; sessionMinutes: number; sessions: number;
  deadline?: string; confidence: number; rationale: string; source: "ai" | "fallback";
};
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export function sanitizeEstimate(raw: unknown, fallback: TaskEstimate): TaskEstimate {
  if (!raw || typeof raw !== "object") return fallback;
  const o = raw as Record<string, unknown>;
  const duration = typeof o.durationMinutes === "number" && Number.isFinite(o.durationMinutes)
    ? clamp(Math.round(o.durationMinutes / 15) * 15, 15, 2400) : fallback.durationMinutes;
  const session = typeof o.sessionMinutes === "number" && Number.isFinite(o.sessionMinutes)
    ? clamp(Math.round(o.sessionMinutes / 5) * 5, 25, 90) : fallback.sessionMinutes;
  const deadline = typeof o.deadline === "string" && !Number.isNaN(Date.parse(o.deadline)) && Date.parse(o.deadline) > Date.now() - 86400000
    ? new Date(o.deadline).toISOString() : fallback.deadline;
  return {
    title: typeof o.title === "string" && o.title.trim() ? o.title.trim().slice(0, 160) : fallback.title,
    durationMinutes: duration, sessionMinutes: Math.min(session, duration),
    sessions: Math.max(1, Math.ceil(duration / Math.min(session, duration))),
    deadline,
    confidence: typeof o.confidence === "number" && Number.isFinite(o.confidence) ? clamp(o.confidence, 0.05, 0.95) : fallback.confidence,
    rationale: typeof o.rationale === "string" && o.rationale.trim() ? o.rationale.trim().slice(0, 240) : fallback.rationale,
    source: "ai",
  };
}
export function deterministicEstimate(text: string, now = new Date()): TaskEstimate {
  const clean = text.trim().slice(0, 200) || "My first task";
  const lower = clean.toLowerCase();
  const explicit = lower.match(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)\b/) ?? lower.match(/(\d+)\s*(minutes?|mins?)\b/);
  let duration = explicit ? Math.round(Number(explicit[1]) * (/^h/.test(explicit[2]) ? 60 : 1)) : 120;
  let rationale = "A starting estimate — adjust it to what you know.";
  if (!explicit) {
    const rules: [RegExp, number, string][] = [
      [/essay|dissertation|thesis/, 300, "Essays usually need research, drafting and editing passes."],
      [/presentation|slides|pitch/, 240, "Slides plus rehearsal usually take a few focused sessions."],
      [/exam|test|revision|study for/, 360, "Exam prep spreads better over several shorter sessions."],
      [/assignment|homework|coursework/, 180, "A typical assignment needs a few focused sessions."],
      [/report|analysis/, 240, "Reports need gathering, writing and a review pass."],
      [/code|build|app|website|bug/, 240, "Building work usually hides a second pass."],
      [/read|chapter|book/, 120, "Reading with notes, in focused sittings."],
      [/email|message|call|book|pay|form/, 30, "A short admin task."],
    ];
    for (const [re, mins, why] of rules) if (re.test(lower)) { duration = mins; rationale = why; break; }
  } else rationale = "You gave the length, so Aevia uses it as-is.";
  duration = clamp(Math.round(duration / 15) * 15, 15, 2400);
  // Deadline: weekday name (+ optional time), tomorrow, or ISO date.
  let deadline: string | undefined;
  const timeMatch = lower.match(/\b(?:by\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/) ?? lower.match(/\b(\d{1,2}):(\d{2})\b/);
  let hour = 17, minute = 0;
  if (timeMatch) { hour = Number(timeMatch[1]); minute = Number(timeMatch[2] ?? 0); if (timeMatch[3] === "pm" && hour < 12) hour += 12; if (timeMatch[3] === "am" && hour === 12) hour = 0; }
  const weekdays = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
  const wd = weekdays.findIndex((d) => new RegExp(`\\b${d}\\b`).test(lower));
  const iso = lower.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) { const d = new Date(`${iso[1]}T00:00:00`); d.setHours(hour, minute, 0, 0); if (d > now) deadline = d.toISOString(); }
  else if (wd >= 0 || /\btomorrow\b/.test(lower)) {
    const d = new Date(now); d.setHours(hour, minute, 0, 0);
    let add = /\btomorrow\b/.test(lower) ? 1 : (wd - now.getDay() + 7) % 7;
    if (add === 0 && d <= now) add = 7;
    d.setDate(d.getDate() + add); deadline = d.toISOString();
  }
  const session = duration <= 50 ? duration : duration <= 180 ? 50 : 60;
  return { title: clean, durationMinutes: duration, sessionMinutes: session,
    sessions: Math.max(1, Math.ceil(duration / session)), deadline,
    confidence: explicit ? 0.9 : 0.35, rationale, source: "fallback" };
}
