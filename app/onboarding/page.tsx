"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useStore } from "@/lib/store";
import { parseIcsCalendarDetailed, partitionAlreadyImported } from "@/lib/ics-import";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { claimIntentForUser, clearIntent, parseIntent } from "@/lib/intent";
import { buildFirstPlanAlternatives, type FirstPlanStrategy } from "@/lib/planner";
import { createClient } from "@/lib/supabase/client";
import { track } from "@/lib/analytics";
import { outcomeMessage, showToast } from "@/components/ui/Toast";
import type { PlannerPreferences, Task } from "@/lib/types";
import { IntentDeck, WEEK_INTENTS, type WeekIntent } from "@/components/onboarding/IntentDeck";
import {
  LEGACY_DRAFT_KEY, applyFingerprint, applyMarkerKey, draftKey,
  mergeRestore, parseApplyMarker, parseDraft, parseDraftValue,
} from "@/lib/onboarding-draft";
import { ONBOARDING_COMPLETED_KEY, hasCompletedOnboarding } from "@/lib/onboarding-gate";
import { aiFetch } from "@/lib/ai-busy";

type Plan = "free" | "student" | "plus";
// Plan choice must go somewhere real (overnight QA P0 #6: paywall theatre).
// Selecting Plus/Student here grants nothing and charges nothing — it routes
// to Membership, where checkout / university-email verification actually
// happen, with the chosen intent preserved in the URL and in selectedPlan.
// Free goes straight to Today. There is no Plus trial (Aziz, 30 Dec 2026).
const PLAN_NEXT: Record<Plan, { href: string; label: string; note: string }> = {
  free: { href: "/today", label: "Continue free",
    note: "You start on Free with 15 AI planning actions a month. You can upgrade anytime in Membership — Plus has no trial and is paid from day one." },
  student: { href: "/membership?plan=student#uni-email", label: "Continue to Membership — verify student status",
    note: "Nothing is charged here and no student entitlement starts yet: you stay on Free until you verify your university email in Membership. After verification your first student month is free, then €24/semester, never auto-charged." },
  plus: { href: "/membership?plan=plus", label: "Continue to Membership — upgrade to Plus",
    note: "Nothing is charged here and Plus does not start yet: you stay on Free until you complete checkout in Membership. Plus is €9/month or €84/year, paid from day one — there is no Plus trial." },
};
const plans: { id: Plan; name: string; price: string; note: string }[] = [
  { id: "free", name: "Free", price: "€0", note: "Core planning, 15 AI planning actions a month." },
  { id: "student", name: "Student", price: "First month free", note: "Then €24/semester, never auto-charged. 150 AI planning actions a month. University email yearly." },
  { id: "plus", name: "Plus", price: "€9/month or €84/year", note: "Yearly is €7/month billed yearly (save €24). 300 fair-use AI planning actions a month." },
];
// Draft persistence lives in lib/onboarding-draft.ts: user-bound key,
// save gated on restore finishing (the old save-on-mount wiped the draft
// before the async restore read it), merge that never overwrites edits.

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
  const [userId, setUserId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  // Latest form values + untouched initials, so async restore can merge
  // without overwriting anything typed while it was in flight.
  const formRef = useRef({ step, task, hours, deadline, deadlineTime, strategy, start, end, plan, lunchEnabled, sleepStart, sleepEnd, weekIntent, sessionMinutes });
  formRef.current = { step, task, hours, deadline, deadlineTime, strategy, start, end, plan, lunchEnabled, sleepStart, sleepEnd, weekIntent, sessionMinutes };
  const initialRef = useRef(formRef.current);
  const tz = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone, []);
  const mins = (v: string) => { const [a, b] = v.split(":").map(Number); return a * 60 + b; };
  const windowValid = mins(end) > mins(start);

  useEffect(() => {
    // Founder welcome: fire on first onboarding arrival (account creation /
    // first sign-in), not only the final plan-choice click. Once-only server-side.
    void fetch("/api/welcome", { method: "POST", keepalive: true }).catch(() => {});
    let cancelled = false;
    (async () => {
      // Legacy unscoped draft: owner unprovable on a shared device, so it
      // is deleted unread rather than leaked into this account.
      try { localStorage.removeItem(LEGACY_DRAFT_KEY); } catch { /* ignore */ }
      let uid: string | null = null;
      let metadata: Record<string, unknown> | undefined;
      try {
        const { data } = await createClient().auth.getUser();
        uid = data.user?.id ?? null;
        metadata = data.user?.user_metadata;
      } catch { /* offline / not configured */ }
      if (cancelled) return;
      // Already onboarded (e.g. signed-in /signup bounced here, or a
      // second tab finished): never re-run onboarding / re-Apply.
      if (hasCompletedOnboarding(metadata)) { router.replace("/today"); return; }
      setUserId(uid);
      // Intent: sessionStorage first (claimed for this account; another
      // account's bound intent is deleted unread, QA P1 #3), then
      // email-signup metadata (cross-device, already account-owned).
      let intent = claimIntentForUser(uid);
      if (!intent) intent = parseIntent(metadata?.first_intent);
      // This account's draft only — never another account's. Local copy
      // vs cross-device copy (user_metadata.onboarding_draft, written
      // debounced below): newest wins, so resuming on another device
      // restores the edits, not the defaults.
      let draft = null;
      if (uid) {
        try {
          draft = parseDraft(localStorage.getItem(draftKey(uid)));
          if (!draft) localStorage.removeItem(draftKey(uid));
        } catch { /* ignore */ }
      }
      const serverDraft = parseDraftValue(metadata?.onboarding_draft);
      if (serverDraft && (!draft || serverDraft.savedAt > draft.savedAt)) draft = serverDraft;
      const restore: Record<string, unknown> = draft ? { ...draft } : {};
      delete restore.savedAt;
      if (intent) {
        // Fresh signup intent wins over the draft for task/hours/deadline
        // (an edited estimate must not revert), draft keeps the rest.
        restore.task = intent.title;
        if (intent.durationMinutes) restore.hours = Math.max(0.25, Math.round(intent.durationMinutes / 15) / 4);
        if (intent.sessionMinutes) restore.sessionMinutes = intent.sessionMinutes;
        if (intent.deadline) {
          const d = new Date(intent.deadline);
          if (!Number.isNaN(d.getTime())) {
            restore.deadline = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
            restore.deadlineTime = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
          }
        }
        if (intent.rationale) setEstimateNote(`${intent.estimateSource === "ai" ? "AI estimate" : "Estimate"}${typeof intent.confidence === "number" ? ` \u00b7 confidence ${Math.round(intent.confidence * 100)}%` : ""} \u2014 ${intent.rationale} Edit hours/deadline if it is wrong.`);
        track("intent_carried", { source: intent.source, has_deadline: Boolean(intent.deadline) });
      }
      // Merge, never overwrite: anything typed while restore was in
      // flight stays; only untouched fields take draft/intent values.
      const merged = mergeRestore(formRef.current, initialRef.current, restore);
      setStep(merged.step); setTask(merged.task); setHours(merged.hours);
      setDeadline(merged.deadline); setDeadlineTime(merged.deadlineTime);
      setStrategy(merged.strategy as FirstPlanStrategy);
      setStart(merged.start); setEnd(merged.end); setPlan(merged.plan as Plan);
      setLunchEnabled(merged.lunchEnabled); setSleepStart(merged.sleepStart);
      setSleepEnd(merged.sleepEnd); setWeekIntent(merged.weekIntent as WeekIntent);
      setSessionMinutes(merged.sessionMinutes);
      // Saving is gated on this flag: before restore finished, the save
      // effect must not write defaults over the stored draft.
      setHydrated(true);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const serverDraftTimer = useRef<number | undefined>(undefined);
  const finishedRef = useRef(false);
  useEffect(() => {
    if (!hydrated || !userId || finishedRef.current) return;
    const ownerId = userId;
    const draft = { step, task, hours, deadline, deadlineTime, strategy, start, end, plan, lunchEnabled, sleepStart, sleepEnd, weekIntent, sessionMinutes, savedAt: Date.now() };
    try { localStorage.setItem(draftKey(ownerId), JSON.stringify(draft)); } catch { /* ignore */ }
    // Cross-device copy, debounced so typing does not spam auth updates.
    // Owner recheck before writing (QA P1 #3): an account switch inside
    // the debounce window must not write this draft into the new
    // account's user_metadata.
    window.clearTimeout(serverDraftTimer.current);
    serverDraftTimer.current = window.setTimeout(() => {
      void (async () => {
        if (finishedRef.current) return;
        try {
          const { data } = await createClient().auth.getSession();
          if (data.session?.user.id !== ownerId) return;
          await createClient().auth.updateUser({ data: { onboarding_draft: draft } });
        } catch { /* draft retries on next edit */ }
      })();
    }, 1500);
  }, [hydrated, userId, step, task, hours, deadline, deadlineTime, strategy, start, end, plan, lunchEnabled, sleepStart, sleepEnd, weekIntent, sessionMinutes]);
  // Clear the pending server-draft write on unmount and on any auth
  // change (sign-out / account switch in another tab).
  useEffect(() => {
    const { data: listener } = createClient().auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || (session && userId && session.user.id !== userId)) {
        window.clearTimeout(serverDraftTimer.current);
      }
    });
    return () => {
      window.clearTimeout(serverDraftTimer.current);
      listener.subscription.unsubscribe();
    };
  }, [userId]);

  async function clearCarriedIntent() {
    clearIntent();
    try { await createClient().auth.updateUser({ data: { first_intent: null } }); } catch { /* session copy already cleared */ }
  }
  async function importIcs(file: File) {
    try {
      const text = await file.text(); const now = new Date(); const endD = new Date(now); endD.setDate(endD.getDate() + 180);
      const parsed = parseIcsCalendarDetailed(text, now.toISOString().slice(0, 10), endD.toISOString().slice(0, 10));
      const { fresh, alreadyImported } = partitionAlreadyImported(parsed.items, events);
      addEvents(fresh.map((i) => ({ title: i.title, start: new Date(`${i.date}T${i.startTime}:00`).toISOString(), durationMinutes: i.durationMinutes, kind: "meeting" as const, origin: "user" as const, allDay: i.allDay, allDayDate: i.allDay ? i.allDayDate ?? i.date : undefined, icsUid: i.icsUid, availability: i.availability })));
      setMsg(`Imported ${fresh.length} fixed events (${alreadyImported.length} duplicates skipped${parsed.skipped.length ? `, ${parsed.skipped.length} unreadable` : ""}${parsed.truncated ? ", import capped at 500 events" : ""}). Review/edit them in Calendar.`);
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
      const r = await aiFetch("/api/ai/estimate-task", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: task.trim(), timeZone: tz }) });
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
    if (appliedRef.current) return; // double-Apply guard (this tab)
    if (!windowValid) { setMsg("Your day window must end after it starts."); return; }
    // Cross-tab guard: appliedRef cannot see another tab. A synchronous
    // localStorage marker (this user + same first task) is checked and
    // set before creating anything, so two tabs cannot both Apply and
    // double-book the same first plan.
    if (userId) {
      const fingerprint = applyFingerprint(task.trim() || "My first task",
        Math.max(15, Math.round(hours * 60)),
        deadline ? new Date(`${deadline}T${deadlineTime || "17:00"}:00`).toISOString() : undefined);
      try {
        if (parseApplyMarker(localStorage.getItem(applyMarkerKey(userId)), fingerprint)) {
          appliedRef.current = true;
          setPlaced("This first plan was already applied (another tab). Choose how you want to start — nothing was duplicated.");
          setStep(2);
          return;
        }
        localStorage.setItem(applyMarkerKey(userId), JSON.stringify({ fingerprint, at: Date.now() }));
      } catch { /* storage unavailable: per-tab guard still applies */ }
    }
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
    // Never skip plan choice silently: "Not now" still shows it. No Plus trial exists.
    setPlaced("No plan applied yet — choose how you want to start. You can build your first plan anytime from Today.");
    setStep(2);
  }
  // Finish onboarding and route by the chosen plan. complete(plan) only
  // records the intent (selectedPlan); entitlement comes solely from
  // Membership checkout/verification, never from this screen.
  async function finish(destination: string) {
    // Stop the debounced draft write first: finishing inside the window
    // must not resurrect the draft after finish clears it (QA P1 #3).
    finishedRef.current = true;
    window.clearTimeout(serverDraftTimer.current);
    complete(plan);
    void fetch("/api/welcome", { method: "POST", keepalive: true }).catch(() => {});
    // Durable, cross-device completion stamp: every auth entry path
    // (Google return, sign-in, terms gate) checks it and routes here
    // exactly once. Awaited so the next navigation cannot bounce back.
    // updateUser reports failure via {error}, it does not throw — the
    // result is checked explicitly (QA P1 #3): on persistent failure the
    // local draft is KEPT (not cleared) and the user is told, so the
    // next sign-in resumes onboarding with the draft intact instead of
    // bouncing back to an empty form; routing still proceeds fail-soft
    // rather than trapping the user here.
    let stampFailed = false;
    let clearDrafts = !userId;
    try {
      const supabase = createClient();
      const { data: sessionData } = await supabase.auth.getSession();
      // Only stamp the account that onboarded; a mid-finish account
      // switch must not mark the new account as onboarded.
      if (!userId || sessionData.session?.user.id === userId) {
        clearDrafts = true;
        const stamp = () => supabase.auth.updateUser({
          data: { [ONBOARDING_COMPLETED_KEY]: new Date().toISOString(), onboarding_draft: null },
        });
        let result = await stamp();
        if (result.error) result = await stamp();
        stampFailed = Boolean(result.error);
        if (stampFailed) clearDrafts = false;
        if (!stampFailed) {
          // Refresh so middleware claims carry the completion stamp and
          // do not bounce /today straight back to /onboarding.
          await supabase.auth.refreshSession().catch(() => undefined);
        }
      }
    } catch { stampFailed = true; clearDrafts = false; }
    if (stampFailed) {
      showToast({ message: "Onboarding finished, but saving your completion failed — you'll be asked once more at next sign-in, with your answers kept." });
    }
    if (clearDrafts) {
      // Only clear the drafts once the durable stamp (which also nulls
      // the server draft) has landed.
      try {
        if (userId) localStorage.removeItem(draftKey(userId));
        localStorage.removeItem(LEGACY_DRAFT_KEY);
      } catch { /* ignore */ }
    }
    clearIntent();
    router.replace(destination);
  }

  return <main className="relative mx-auto min-h-screen max-w-6xl overflow-x-clip px-5 py-10 text-fg">
    <AeviaWordmark size="md" />
    <ol className="mt-8 flex flex-wrap gap-2 text-[12px] text-fg-muted">{["Your week", "First plan", "Choose plan", "Start"].map((x, i) => <li key={x} className={i === step ? "rounded-full bg-[var(--gold-soft)] px-3 py-1 text-gold" : "px-3 py-1"}>{i + 1}. {x}</li>)}</ol>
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
    {step === 2 && <section className="mx-auto mt-8 max-w-3xl"><h1 className="text-[32px] font-light">Choose your plan</h1><p className="mt-3 text-fg-muted">Free includes 15 AI planning actions a month. Students: first month free, then €24/semester, never auto-charged. Plus is €9/month or €84/year, paid from day one — there is no Plus trial.</p><p role="status" className="mt-3 rounded-xl bg-[var(--surface)] p-4 text-sm">{placed}</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-3">{plans.map((p) => <button key={p.id} aria-pressed={plan === p.id} onClick={() => setPlan(p.id)} className={`rounded-2xl border p-5 text-left ${plan === p.id ? "border-[var(--gold)]" : "border-[var(--border)]"}`}><b>{p.name}</b><p className="mt-2 text-gold">{p.price}</p><p className="mt-2 text-sm text-fg-muted">{p.note}</p></button>)}</div>
      <p role="status" className="mt-4 text-sm text-fg-muted">{PLAN_NEXT[plan].note}</p>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <button className="btn btn-gold" onClick={() => finish(PLAN_NEXT[plan].href)}>{PLAN_NEXT[plan].label}</button>
        {plan !== "free" && <button className="btn" onClick={() => finish("/today")}>Go to Today on Free instead</button>}
      </div></section>}
  </main>;
}
