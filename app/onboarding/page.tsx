"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { parseIcsCalendar } from "@/lib/ics-import";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { clearIntent, parseIntent, readIntent } from "@/lib/intent";
import { buildFirstPlanAlternatives, type FirstPlanStrategy } from "@/lib/planner";
import { createClient } from "@/lib/supabase/client";
import { track } from "@/lib/analytics";
import { outcomeMessage, showToast } from "@/components/ui/Toast";
import type { PlannerPreferences, Task } from "@/lib/types";
import { IntentDeck, WEEK_INTENTS, type WeekIntent } from "@/components/onboarding/IntentDeck";

type Plan = "free" | "student" | "plus";
const plans: { id: Plan; name: string; price: string; note: string }[] = [
  { id: "free", name: "Free", price: "€0", note: "Core planning, 15 AI actions/month." },
  { id: "student", name: "Student", price: "First semester free", note: "Then €24/semester, never auto-charged. 150 AI actions/month. University email yearly." },
  { id: "plus", name: "Plus", price: "€9/month or €84/year", note: "Yearly is €7/month billed yearly (save €24). 300 fair-use AI actions/month." },
];
const DRAFT_KEY = "aevia-onboarding-draft";
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export default function OnboardingPage() {
  const router = useRouter();
  const prefs = useStore((s) => s.plannerPreferences);
  const updatePrefs = useStore((s) => s.updatePlannerPreferences);
  const createTask = useStore((s) => s.createTask);
  const addEvents = useStore((s) => s.addEvents);
  const complete = useStore((s) => s.completeOnboarding);
  const setFirstPlan = useStore((s) => s.setFirstPlan);
  const undoPlacement = useStore((s) => s.undoPlacement);
  const events = useStore((s) => s.events);
  const [step, setStep] = useState(0);
  const [task, setTask] = useState("");
  const [hours, setHours] = useState(5);
  const [deadline, setDeadline] = useState("");
  const [deadlineTime, setDeadlineTime] = useState("17:00");
  const [strategy, setStrategy] = useState<FirstPlanStrategy>("balanced");
  const [estimateNote, setEstimateNote] = useState("");
  const [sessionMinutes, setSessionMinutes] = useState(60);
  const [estimating, setEstimating] = useState(false);
  const [start, setStart] = useState("09:00");
  const [end, setEnd] = useState("20:00");
  const [lunchEnabled, setLunchEnabled] = useState(true);
  const [sleepStart, setSleepStart] = useState("");
  const [sleepEnd, setSleepEnd] = useState("");
  const [plan, setPlan] = useState<Plan>("student");
  const [weekIntent, setWeekIntent] = useState<WeekIntent>("work-study");
  // Intent choice is functional: it seeds the day window/sleep defaults below,
  // which stay fully editable. Restoring a draft never reapplies defaults.
  function chooseIntent(intent: WeekIntent) {
    setWeekIntent(intent);
    if (intent === "work-study") { setStart("07:00"); setEnd("21:00"); setLunchEnabled(true); }
    if (intent === "study-first") { setStart("08:00"); setEnd("22:00"); setLunchEnabled(true); }
    if (intent === "life-full") { setStart("08:00"); setEnd("20:00"); setLunchEnabled(true); setSleepStart("23:00"); setSleepEnd("07:00"); }
  }
  const [msg, setMsg] = useState("");
  const [placed, setPlaced] = useState("");
  const appliedRef = useRef(false);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const mins = (v: string) => { const [a, b] = v.split(":").map(Number); return a * 60 + b; };
  const windowValid = mins(end) > mins(start);

  useEffect(() => {
    // Founder welcome: fire on first onboarding arrival (account creation /
    // first sign-in), not only the final trial click. Once-only server-side.
    void fetch("/api/welcome", { method: "POST", keepalive: true }).catch(() => {});
    let cancelled = false;
    (async () => {
      // Intent: sessionStorage first, then email-signup metadata (cross-device).
      let intent = readIntent();
      if (!intent) {
        try {
          const { data } = await createClient().auth.getUser();
          intent = parseIntent(data.user?.user_metadata?.first_intent);
        } catch { /* offline / not configured */ }
      }
      if (cancelled) return;
      if (intent) {
        setTask(intent.title);
        if (intent.durationMinutes) setHours(Math.max(0.25, Math.round(intent.durationMinutes / 15) / 4));
        if (intent.sessionMinutes) setSessionMinutes(intent.sessionMinutes);
        if (intent.rationale) setEstimateNote(`${intent.estimateSource === "ai" ? "AI estimate" : "Estimate"}${typeof intent.confidence === "number" ? ` · confidence ${Math.round(intent.confidence * 100)}%` : ""} — ${intent.rationale} Edit hours/deadline if it is wrong.`);
        if (intent.deadline) { const d = new Date(intent.deadline); if (!Number.isNaN(d.getTime())) { setDeadline(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`); setDeadlineTime(`${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`); } }
        track("intent_carried", { source: intent.source, has_deadline: Boolean(intent.deadline) });
      }
      try {
        const r = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null");
        if (r && Date.now() - (r.savedAt ?? 0) <= DRAFT_TTL_MS) {
          setStep(r.step || 0);
          // Fresh signup intent wins over a stale onboarding draft from a
          // previous account/session (edited 4h + deadline must not revert).
          if (!intent) { setHours(r.hours || 5); setDeadline(r.deadline || ""); setDeadlineTime(r.deadlineTime || "17:00"); }
          if (["balanced","light","deadline"].includes(r.strategy)) setStrategy(r.strategy);
          setStart(r.start || "09:00"); setEnd(r.end || "20:00"); setPlan(r.plan || "student");
          if (r.task && !intent) setTask(r.task);
          if (typeof r.lunchEnabled === "boolean") setLunchEnabled(r.lunchEnabled);
          setSleepStart(r.sleepStart || ""); setSleepEnd(r.sleepEnd || "");
          if (WEEK_INTENTS.some((i) => i.id === r.weekIntent)) setWeekIntent(r.weekIntent);
        } else if (r) localStorage.removeItem(DRAFT_KEY);
      } catch { /* ignore */ }
    })();
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ step, task, hours, deadline, deadlineTime, strategy, start, end, plan, lunchEnabled, sleepStart, sleepEnd, weekIntent, savedAt: Date.now() })); } catch { /* ignore */ }
  }, [step, task, hours, deadline, deadlineTime, strategy, start, end, plan, lunchEnabled, sleepStart, sleepEnd, weekIntent]);

  async function clearCarriedIntent() {
    clearIntent();
    try { await createClient().auth.updateUser({ data: { first_intent: null } }); } catch { /* session copy already cleared */ }
  }
  async function importIcs(file: File) {
    try {
      const text = await file.text(); const now = new Date(); const endD = new Date(now); endD.setDate(endD.getDate() + 180);
      const items = parseIcsCalendar(text, now.toISOString().slice(0, 10), endD.toISOString().slice(0, 10));
      const seen = new Set(events.map((e) => `${e.title}|${e.start}`));
      const fresh = items.filter((i) => !seen.has(`${i.title}|${new Date(`${i.date}T${i.startTime}:00`).toISOString()}`));
      addEvents(fresh.map((i) => ({ title: i.title, start: new Date(`${i.date}T${i.startTime}:00`).toISOString(), durationMinutes: i.durationMinutes, kind: "meeting" as const, origin: "user" as const, allDay: i.allDay })));
      setMsg(`Imported ${fresh.length} fixed events (${items.length - fresh.length} duplicates skipped). Review/edit them in Calendar.`);
    } catch (e) { setMsg(e instanceof Error ? e.message : "Import failed."); }
  }
  function candidatePrefs(capacitySet: boolean): PlannerPreferences {
    return { ...prefs, workStartMinutes: mins(start), workEndMinutes: mins(end), timezone: tz,
      lunchEnabled,
      sleepStartMinutes: sleepStart ? mins(sleepStart) : undefined,
      sleepEndMinutes: sleepEnd ? mins(sleepEnd) : undefined,
      capacitySetAt: capacitySet ? new Date().toISOString() : prefs.capacitySetAt };
  }
  // Preview = applied: the selected alternative's blocks are exactly what Apply persists.
  const alternatives = useMemo(() => {
    if (step !== 1) return null;
    const tempTask: Task = { id: "first-plan-preview", title: task.trim() || "My first task",
      durationMinutes: Math.max(15, Math.round(hours * 60)), focusBlockMinutes: sessionMinutes, splitPreference: true,
      deadline: deadline ? new Date(`${deadline}T${deadlineTime || "17:00"}:00`).toISOString() : undefined,
      recurrence: { kind: "none" }, project: "university" };
    return buildFirstPlanAlternatives(tempTask, events, candidatePrefs(true), new Date());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, task, hours, deadline, deadlineTime, start, end, lunchEnabled, sleepStart, sleepEnd, events]);
  const preview = alternatives?.find((a) => a.id === strategy) ?? null;
  useEffect(() => {
    if (step === 1 && preview) track("first_plan_previewed", { blocks: preview.blocks.length, still_needs_time: preview.unscheduledMinutes > 0 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  async function estimateTask() {
    if (!task.trim() || estimating) return; setEstimating(true);
    try {
      const r = await fetch("/api/ai/estimate-task", { method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": `estimate-${Date.now()}` }, body: JSON.stringify({ text: task.trim(), timeZone: tz }) });
      const d = await r.json();
      if (d && typeof d.durationMinutes === "number") {
        setHours(Math.max(0.25, Math.round(d.durationMinutes / 15) / 4));
        if (d.sessionMinutes) setSessionMinutes(d.sessionMinutes);
        if (d.deadline) { const dl = new Date(d.deadline); setDeadline(`${dl.getFullYear()}-${String(dl.getMonth() + 1).padStart(2, "0")}-${String(dl.getDate()).padStart(2, "0")}`); setDeadlineTime(`${String(dl.getHours()).padStart(2, "0")}:${String(dl.getMinutes()).padStart(2, "0")}`); }
        setEstimateNote(`${d.source === "ai" ? "AI estimate" : "Estimate"} · confidence ${Math.round((d.confidence ?? 0) * 100)}% — ${d.rationale} Edit hours/deadline if it is wrong.`);
      }
    } catch { setEstimateNote("Estimate unavailable — set the hours yourself."); }
    setEstimating(false);
  }
  function applyPlan(skippedCapacity: boolean) {
    if (appliedRef.current) return; // double-Apply guard
    if (!windowValid) { setMsg("Your day window must end after it starts."); return; }
    appliedRef.current = true;
    const capacity = candidatePrefs(!skippedCapacity);
    updatePrefs(capacity);
    track("capacity_set", { skipped: skippedCapacity, lunch_enabled: lunchEnabled });
    // Recompute only on the skip path (no preview shown); Apply persists preview blocks verbatim.
    const tempTask: Task = { id: "first-plan-preview", title: task.trim() || "My first task",
      durationMinutes: Math.max(15, Math.round(hours * 60)), focusBlockMinutes: sessionMinutes, splitPreference: true,
      deadline: deadline ? new Date(`${deadline}T${deadlineTime || "17:00"}:00`).toISOString() : undefined,
      recurrence: { kind: "none" }, project: "university" };
    const blocks = !skippedCapacity && preview ? preview.blocks
      : buildFirstPlanAlternatives(tempTask, useStore.getState().events, capacity, new Date())[0].blocks;
    const id = createTask({ title: tempTask.title, durationMinutes: tempTask.durationMinutes, focusBlockMinutes: sessionMinutes,
      splitPreference: true, deadline: tempTask.deadline, recurrence: { kind: "none" }, project: "university" },
      { autoSchedule: false });
    const eventIds = addEvents(blocks.map((b) => ({ title: tempTask.title, start: b.start, durationMinutes: b.durationMinutes,
      kind: "task" as const, taskId: id, origin: "aevia" as const, project: "university" as const })));
    const scheduled = blocks.reduce((s, b) => s + b.durationMinutes, 0);
    const outcome = { scheduledMinutes: scheduled, unscheduledMinutes: Math.max(0, tempTask.durationMinutes - scheduled),
      placedBlocks: blocks.map((b, i) => ({ id: eventIds[i], start: b.start, durationMinutes: b.durationMinutes })),
      reason: tempTask.deadline && new Date(tempTask.deadline) <= new Date() && scheduled === 0 ? "deadline-passed" as const : undefined };
    setPlaced(blocks.length
      ? blocks.map((b) => `${new Date(b.start).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} (${b.durationMinutes}m)`).join(" · ")
        + (outcome.unscheduledMinutes ? ` · ${outcome.unscheduledMinutes}m still needs time — Find time in Calendar.` : "")
      : "No slot fits yet. Your task is saved visibly unscheduled — adjust hours or imports, then Find time in Calendar.");
    showToast({ message: outcomeMessage(outcome), actionLabel: eventIds.length ? "Undo" : undefined,
      onAction: eventIds.length ? () => undoPlacement(eventIds) : undefined });
    track("first_task_created", { placed: outcome.unscheduledMinutes === 0 ? "full" : scheduled > 0 ? "partial" : "none", has_deadline: Boolean(deadline) });
    track("first_plan_applied", { blocks: blocks.length });
    setFirstPlan({ step: 2, capacitySet: !skippedCapacity });
    void clearCarriedIntent();
    setStep(2);
  }
  function dismiss() {
    // Never skip trial/paywall silently: "Not now" still shows plan choice.
    setPlaced("No plan applied yet — choose how you want to start. You can build your first plan anytime from Today.");
    setStep(2);
  }

  return <main className="relative mx-auto min-h-screen max-w-6xl overflow-x-clip px-5 py-10 text-fg">
    <AeviaWordmark size="md" />
    <ol className="mt-8 flex flex-wrap gap-2 text-[12px] text-fg-muted">{["Your week", "First plan", "Choose plan", "Today"].map((x, i) => <li key={x} className={i === step ? "rounded-full bg-[var(--gold-soft)] px-3 py-1 text-gold" : "px-3 py-1"}>{i + 1}. {x}</li>)}</ol>
    {step === 0 && <section className="relative mt-8">
      <div aria-hidden="true" className="ob-ghost">YOUR WEEK</div>
      <div className="relative text-center">
        <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-gold">Start with your real life</p>
        <h1 className="mt-3 text-[44px] font-medium leading-none tracking-[-0.03em] sm:text-[64px]">What are you juggling?</h1>
        <p className="mx-auto mt-4 max-w-[52ch] text-[17px] leading-relaxed text-fg-muted">Pick the shape of your week. Aevia builds capacity around it, not the other way round.</p>
      </div>
      <div className="relative mt-12"><IntentDeck value={weekIntent} onChange={chooseIntent} /></div>
      <p role="status" className="relative mx-auto mt-10 max-w-[760px] border-t border-[var(--border)] pt-6 text-center text-[19px] leading-relaxed">
        <b className="font-semibold text-gold">{WEEK_INTENTS.find((i) => i.id === weekIntent)?.name}.</b>{" "}
        {WEEK_INTENTS.find((i) => i.id === weekIntent)?.result}
      </p>
      <div className="mx-auto max-w-3xl">
      <h2 className="mt-12 text-[28px] font-light">Your week, honestly.</h2><p className="mt-2 text-fg-muted">Defaults follow your pick in {tz} — change only what is wrong.</p>
      <label className="mt-6 block text-sm">What needs time?<input className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" value={task} onChange={(e) => setTask(e.target.value)} placeholder="Finish my history essay" /></label>
      <div className="mt-2 flex flex-wrap items-center gap-3"><button type="button" className="btn" disabled={!task.trim() || estimating} onClick={estimateTask}>{estimating ? "Estimating…" : "Estimate length with AI"}</button>{estimateNote && <p role="status" className="max-w-[52ch] text-sm text-fg-muted">{estimateNote}</p>}</div>
      <div className="mt-4 grid gap-4 sm:grid-cols-3"><label>Hours<input type="number" min="0.25" max="40" step="0.25" className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" value={hours} onChange={(e) => setHours(Number(e.target.value))} /></label>
      <label>Deadline (optional)<span className="mt-2 flex gap-2"><input type="date" aria-label="Deadline date" className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" value={deadline} onChange={(e) => setDeadline(e.target.value)} /><input type="time" aria-label="Deadline time" value={deadlineTime} onChange={(e) => setDeadlineTime(e.target.value)} className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></span></label>
      <label>Day window<span className="mt-2 flex gap-2"><input type="time" aria-label="Day starts" value={start} onChange={(e) => setStart(e.target.value)} className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /><input type="time" aria-label="Day ends" value={end} onChange={(e) => setEnd(e.target.value)} className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></span></label></div>
      {!windowValid && <p role="alert" className="mt-3 text-sm text-[#efa2ab]">Your day window must end after it starts.</p>}
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={lunchEnabled} onChange={(e) => setLunchEnabled(e.target.checked)} className="h-4 w-4 accent-[var(--gold)]" />Protect lunch</label>
        <label>Sleep from (optional)<input type="time" value={sleepStart} onChange={(e) => setSleepStart(e.target.value)} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
        <label>Wake at (optional)<input type="time" value={sleepEnd} onChange={(e) => setSleepEnd(e.target.value)} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      </div>
      <h2 className="mt-8 font-medium">Already planned? Bring it in.</h2><div className="mt-3 grid gap-3 sm:grid-cols-2">
      <button className="btn" onClick={() => setMsg("Google Calendar connect opens after verification. Use ICS, screenshot, manual, or later for now.")}>Google Calendar — after verification</button>
      <label className="btn cursor-pointer justify-center">Upload .ics<input hidden type="file" accept=".ics,text/calendar" onChange={(e) => e.target.files?.[0] && importIcs(e.target.files[0])} /></label>
      <a className="btn justify-center" href="/calendar">Import calendar screenshot</a>
      <button className="btn" onClick={() => setMsg("Manual is fine — add fixed events in Calendar anytime.")}>Add manually later</button></div>
      {msg && <p role="status" className="mt-4 text-sm text-gold">{msg}</p>}<p className="mt-2 text-sm text-fg-muted">{events.length} fixed events currently in Aevia.</p>
      <button className="btn btn-gold mt-8" disabled={!windowValid} onClick={() => { setFirstPlan({ step: 1 }); setStep(1); }}>Preview my {weekIntent === "work-study" ? "work-and-study" : weekIntent === "study-first" ? "study-first" : "life-full"} plan</button>{" "}
      <button className="btn mt-8" onClick={() => applyPlan(true)}>Skip — use defaults</button>{" "}
      <button className="btn mt-8" onClick={dismiss}>Not now</button></div></section>}
    {step === 1 && <section className="mx-auto mt-8 max-w-3xl"><h1 className="text-[32px] font-light">Your first plan</h1>
      <p className="mt-3 text-fg-muted">“{task || "My first task"}” — estimated <b className="text-fg">{hours}h total</b>{deadline ? `, due ${new Date(`${deadline}T${deadlineTime}:00`).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })}` : ""}. Sessions sit inside {start}–{end}, around fixed events{lunchEnabled ? " and lunch" : ""}, with real breaks. Nothing applies until you tap — what you see is exactly what applies.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Plan style">
        {alternatives?.map((a) => <button key={a.id} role="radio" aria-checked={strategy === a.id} onClick={() => setStrategy(a.id)} className={`rounded-2xl border p-4 text-left ${strategy === a.id ? "border-[var(--gold)] bg-[var(--gold-soft)]" : "border-[var(--border)]"}`}>
          <b>{a.label}</b>
          <p className="mt-1 text-sm text-gold">{Math.round(a.scheduledMinutes / 6) / 10}h scheduled · {a.blocks.length} session{a.blocks.length === 1 ? "" : "s"} · {a.daysUsed} day{a.daysUsed === 1 ? "" : "s"}</p>
          <p className="mt-1 text-sm text-fg-muted">{a.note}</p>
          {a.unscheduledMinutes > 0 && <p className="mt-1 text-sm text-[#efa2ab]">{a.unscheduledMinutes}m does not fit this way.</p>}
        </button>)}
      </div>
      {preview && preview.blocks.length > 0
        ? <ul className="mt-5 space-y-2">{preview.blocks.map((b, i) => { const s0 = new Date(b.start); const e0 = new Date(s0.getTime() + b.durationMinutes * 60000); return <li key={i} className="flex flex-wrap justify-between gap-2 rounded-xl bg-[var(--surface)] p-3 text-sm"><span>{s0.toLocaleString([], { weekday: "long", day: "numeric", month: "short" })}</span><span className="text-fg-muted">{s0.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}–{e0.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {b.durationMinutes} minutes</span></li>; })}</ul>
        : <p role="status" className="mt-5 rounded-xl bg-[var(--surface)] p-4 text-sm">No slot fits yet. Apply anyway to save it visibly unscheduled, or adjust your hours.</p>}
      {preview && preview.unscheduledMinutes > 0 && preview.blocks.length > 0 && <p className="mt-3 text-sm text-gold">{preview.unscheduledMinutes} minutes still needs time — it stays on the task, visible in Calendar, not hidden.</p>}
      <button className="btn btn-gold mt-8" onClick={() => applyPlan(false)}>Apply {preview?.label.toLowerCase()} plan</button>{" "}
      <button className="btn mt-8" onClick={() => setStep(0)}>Adjust</button></section>}
    {step === 2 && <section className="mx-auto mt-8 max-w-3xl"><h1 className="text-[32px] font-light">Start your trial</h1><p className="mt-3 text-fg-muted">Students: first semester free, then €24/semester, never auto-charged. Plus: €9/month or €84/year. Free stays free. No card now.</p><p role="status" className="mt-3 rounded-xl bg-[var(--surface)] p-4 text-sm">{placed}</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-3">{plans.map((p) => <button key={p.id} aria-pressed={plan === p.id} onClick={() => setPlan(p.id)} className={`rounded-2xl border p-5 text-left ${plan === p.id ? "border-[var(--gold)]" : "border-[var(--border)]"}`}><b>{p.name}</b><p className="mt-2 text-gold">{p.price}</p><p className="mt-2 text-sm text-fg-muted">{p.note}</p></button>)}</div>
      <p className="mt-4 text-sm text-fg-muted">No card now. Student verification happens after signup; if it fails you stay Free.</p>
      <button className="btn btn-gold mt-8" onClick={() => { complete(plan); void fetch("/api/welcome",{method:"POST",keepalive:true}).catch(()=>{}); try { localStorage.removeItem(DRAFT_KEY); } catch { /* ignore */ } router.replace("/today"); }}>{plan === "free" ? "Continue free" : `Start ${plans.find((p) => p.id === plan)?.name} trial`}</button></section>}
  </main>;
}
