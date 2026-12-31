"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { CalendarDays, CalendarPlus, Check, ChevronDown, Image as ImageIcon, ListTodo } from "lucide-react";
import { useStore } from "@/lib/store";
import { availableMinutesToday, derivePlanHealth } from "@/lib/plan-health";
import { TodayTimeline } from "@/components/today/TodayTimeline";
import { TodayTasksPanel } from "@/components/today/TodayTasksPanel";
import { WeeklyReviewCard } from "@/components/today/WeeklyReviewCard";
import { TodayCommandPanel } from "@/components/aevia/TodayCommandPanel";
import { FocusWidget } from "@/components/today/FocusWidget";
import { CreateTaskModal } from "@/components/tasks/CreateTaskModal";
import { CreateEventModal } from "@/components/calendar/CreateEventModal";
import { useProfile } from "@/components/shell/ProfileProvider";
import type { TodayBackground } from "@/lib/store";
import { analyticsConsent, maybeTrackD7, track } from "@/lib/analytics";
import { Odometer } from "@/components/ui/transitions";

const scenes: Array<{ id: TodayBackground; label: string; image: string }> = [
  { id: "mountains", label: "Mountains", image: "/today-scene-mountains.jpg" },
  { id: "cafe", label: "Coffee shop", image: "/today-scene-cafe.jpg" },
  { id: "library", label: "Library", image: "/today-scene-library.jpg" },
  { id: "rain", label: "Rainy city", image: "/today-scene-rain.jpg" },
];

function fmtMinutes(total: number) {
  const safe = Math.max(0, Math.round(total));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

export default function TodayPage() {
  const { displayName, signupAt } = useProfile();
  const tasks = useStore((state) => state.tasks);
  const events = useStore((state) => state.events);
  const preferences = useStore((state) => state.plannerPreferences);
  const firstPlan = useStore((state) => state.firstPlan);
  const todayBackground = useStore((state) => state.todayBackground);
  const focusModeOpen = useStore((state) => state.focusModeOpen);
  const setTodayBackground = useStore((state) => state.setTodayBackground);
  const [now, setNow] = useState<Date | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [createEventOpen, setCreateEventOpen] = useState(false);
  const [createEventStart, setCreateEventStart] = useState<Date | null>(null);
  const [sceneMenuOpen, setSceneMenuOpen] = useState(false);
  const sceneMenuRef = useRef<HTMLDivElement>(null);
  const [focusTaskRequest, setFocusTaskRequest] = useState<string | undefined>();
  const [focusStartRequest, setFocusStartRequest] = useState<{ taskId: string; durationMinutes: number; requestId: string } | undefined>();

  // D7 retention (wave-2 QA P2 residual): anchored to the account's
  // signup time from the auth profile, never to a per-browser
  // first-seen timestamp (which reset per browser/storage-clear and
  // drifted the metric). maybeTrackD7 itself is consent-gated and
  // once-only; no signup anchor (signed out / still loading) = no event.
  useEffect(() => {
    if (signupAt === null) return;
    maybeTrackD7(signupAt);
  }, [signupAt]);

  useEffect(() => {
    try {
      // No analytics storage before consent (ePrivacy): only track when granted.
      if (analyticsConsent() !== "granted") { setNow(new Date()); const t = window.setInterval(() => setNow(new Date()), 30_000); return () => window.clearInterval(t); }
      if (!localStorage.getItem("aevia-first-block-seen") && useStore.getState().events.some((e) => e.kind === "task" && e.origin === "aevia" && !e.cancelled)) {
        localStorage.setItem("aevia-first-block-seen", "1");
        track("first_block_seen");
      }
    } catch { /* analytics never blocks Today */ }
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!sceneMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!sceneMenuRef.current?.contains(event.target as Node)) setSceneMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSceneMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sceneMenuOpen]);

  const todayData = useMemo(() => {
    if (!now) return null;
    const todaysEvents = events.filter((event) => {
      const start = new Date(event.start);
      return !event.cancelled && start.getFullYear() === now.getFullYear() && start.getMonth() === now.getMonth() && start.getDate() === now.getDate();
    }).sort((a, b) => a.start.localeCompare(b.start));
    const taskIds = new Set(todaysEvents.map((event) => event.taskId).filter((id): id is string => Boolean(id)));
    const dueToday = tasks.filter((task) => task.deadline && new Date(task.deadline).toDateString() === now.toDateString());
    const completedToday = tasks.filter((task) => task.completedAt && new Date(task.completedAt).toDateString() === now.toDateString());
    const dayTasks = Array.from(new Map([...dueToday, ...completedToday, ...tasks.filter((task) => taskIds.has(task.id))].map((task) => [task.id, task])).values());
    const current = todaysEvents.find((event) => {
      const start = new Date(event.start).getTime();
      return start <= now.getTime() && start + event.durationMinutes * 60_000 > now.getTime();
    }) ?? null;
    const upcoming = todaysEvents.filter((event) => new Date(event.start).getTime() > now.getTime());
    const placedMinutes = todaysEvents.filter((event) => event.kind === "task").reduce((sum, event) => sum + event.durationMinutes, 0);
    const completed = dayTasks.filter((task) => task.completed).length;

    // Available focus: shared planner-consistent capacity (expanded
    // recurrence/overnight, union of overlaps, sleep guardrail, lunch
    // reserve, buffer) so Today, plan health and the planner agree.
    const availableMinutes = availableMinutesToday(events, preferences, now);
    const windowEnd = new Date(now); windowEnd.setHours(0, preferences.workEndMinutes, 0, 0);
    const scheduledTaskIds = new Set(events.filter((event) => !event.cancelled && event.taskId && new Date(event.start).getTime() + event.durationMinutes * 60_000 > now.getTime()).map((event) => event.taskId));
    const stillMinutes = tasks
      .filter((task) => !task.completed && !scheduledTaskIds.has(task.id) && (!task.deadline || new Date(task.deadline).toDateString() === now.toDateString() || new Date(task.deadline) < now))
      .reduce((sum, task) => sum + task.durationMinutes, 0);
    return { todaysEvents, dayTasks, current, upcoming, placedMinutes, completed, availableMinutes, stillMinutes, windowEnd };
  }, [events, now, preferences, tasks]);

  const health = derivePlanHealth(tasks, events, preferences, now ?? new Date());
  const greeting = now ? (now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening") : "Good morning";
  const selectedScene = scenes.find((scene) => scene.id === todayBackground) ?? scenes[0];
  const place = Intl.DateTimeFormat().resolvedOptions().timeZone.split("/").pop()?.replaceAll("_", " ") ?? "Local time";
  const available = todayData?.availableMinutes ?? 0;
  const placed = todayData?.placedMinutes ?? 0;
  const still = todayData?.stillMinutes ?? 0;
  const barTotal = Math.max(1, placed + still);

  return <div className="min-h-screen bg-[var(--bg)]">
    <div className="mx-auto w-full max-w-[1560px] px-4 pb-10 pt-6 sm:px-6 xl:px-8">
      {/* Scene band: demoted photo, prominent clock, now/next */}
      <section aria-label="Scene and current time" className="relative z-20 mb-6 flex min-h-[164px] items-end rounded-[22px] sm:min-h-[188px]">
        <div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-[22px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={selectedScene.image} alt="" className="absolute inset-0 h-full w-full object-cover object-[center_38%] brightness-[.62] saturate-[.92]" />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(5,6,8,.78),rgba(5,6,8,.28)_58%,rgba(5,6,8,.05)),linear-gradient(0deg,rgba(5,6,8,.55),transparent_55%)]" />
        </div>
        <div className="relative z-10 flex w-full items-end justify-between gap-6 px-5 py-5 sm:px-8 sm:py-7">
          <div>
            <p className="text-[15px] text-[#e8e2d4]">{greeting}{displayName ? `, ${displayName}` : ""}</p>
            {!displayName && <a href="/settings/password" className="text-[11px] text-[#efbd59] hover:underline">Add your name in account settings</a>}
            <div className="text-[54px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-white [text-shadow:0_2px_24px_rgba(0,0,0,.45)] sm:text-[72px]">
              <time aria-label={now ? `Local time ${format(now, "HH:mm")}` : "Local time"}>{now ? format(now, "HH:mm") : "--:--"}</time>
            </div>
            <p className="mt-1.5 text-[14px] text-[#d8d2c2]">{now ? `${new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(now)}, ${place}` : ""}</p>
          </div>
          <div className="hidden shrink-0 text-right text-[#f2efe8] sm:block">
            {todayData?.current ? <>
              <p className="text-[13px] text-[#cfc9b8]">Now</p>
              <p className="max-w-[320px] truncate text-[19px] font-medium">{todayData.current.title}</p>
              <p className="text-[13px] text-[#cfc9b8]">until {format(new Date(new Date(todayData.current.start).getTime() + todayData.current.durationMinutes * 60_000), "HH:mm")}{todayData.upcoming[0] ? `, then ${todayData.upcoming[0].title} ${format(new Date(todayData.upcoming[0].start), "HH:mm")}` : ""}</p>
            </> : todayData?.upcoming[0] ? <>
              <p className="text-[13px] text-[#cfc9b8]">Next</p>
              <p className="max-w-[320px] truncate text-[19px] font-medium">{todayData.upcoming[0].title}</p>
              <p className="text-[13px] text-[#cfc9b8]">at {format(new Date(todayData.upcoming[0].start), "HH:mm")}</p>
            </> : <p className="text-[13px] text-[#cfc9b8]">Nothing else scheduled today</p>}
          </div>
        </div>
        <div ref={sceneMenuRef} className="absolute right-4 top-4 z-30">
          <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-black/35 px-3 py-1.5 text-[12px] text-white backdrop-blur transition hover:bg-black/55" aria-expanded={sceneMenuOpen} aria-label={`Choose background scene, current scene: ${selectedScene.label}`} onClick={() => setSceneMenuOpen((open) => !open)}><ImageIcon size={14} /><span className="hidden sm:inline">Scene</span><ChevronDown size={13} /></button>
          {sceneMenuOpen && <div className="absolute right-0 top-10 z-30 w-[284px] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-3 shadow-2xl">
            <div className="mb-2 px-1"><p className="text-[12px] font-medium text-fg">Choose your scene</p><p className="mt-0.5 text-[10px] text-fg-muted">A calmer backdrop for your day.</p></div>
            <div className="grid grid-cols-2 gap-2">
              {scenes.map((scene, sceneIndex) => {
                const active = scene.id === todayBackground;
                return <button key={scene.id} type="button" aria-pressed={active} onClick={() => { setTodayBackground(scene.id); setSceneMenuOpen(false); }} className={`stagger-item group relative h-[76px] overflow-hidden rounded-xl border text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)] ${active ? "border-[var(--gold)] ring-1 ring-[var(--gold)]" : "border-white/10 hover:border-white/40"}`} style={{ "--stagger-i": sceneIndex, backgroundImage: `linear-gradient(0deg, rgba(7,9,12,.76), rgba(7,9,12,.03) 85%), url("${scene.image}")`, backgroundSize: "cover", backgroundPosition: "center" } as React.CSSProperties}>
                  <span className="absolute inset-x-2 bottom-2 flex items-center justify-between text-[11px] font-medium text-white">{scene.label}{active && <Check size={13} className="text-[#f0c878]" />}</span>
                </button>;
              })}
            </div>
          </div>}
        </div>
      </section>

      {firstPlan.status === "pending" && (
        <section aria-label="Get started with Aevia" className="mb-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 className="text-[24px] font-medium tracking-[-0.02em] text-fg">Build your first realistic day.</h2>
          <p className="mt-2 max-w-2xl text-[14px] leading-6 text-fg-muted">Add one task and one fixed commitment. Aevia will use your available time to help place the work, then you can ask Aevia AI to plan or recover the day.</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <button type="button" className="btn btn-gold" onClick={() => setCreateTaskOpen(true)}><ListTodo size={15} /> Add your first task</button>
            <button type="button" className="btn" onClick={() => { setCreateEventStart(new Date()); setCreateEventOpen(true); }}><CalendarPlus size={15} /> Add a fixed event</button>
            <a href="/calendar" className="btn">Import or connect calendar</a>
            <a href="/onboarding" className="btn">Finish your first plan</a>
          </div>
        </section>
      )}
      {firstPlan.status === "dismissed" && (
        <p className="mb-6 text-[12px] text-fg-muted"><a href="/onboarding" className="text-gold hover:underline">Finish your first plan</a> whenever you are ready.</p>
      )}

      {/* Independent columns: the taller side column cannot push the centerpiece down. */}
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,68fr)_minmax(320px,32fr)]">
        <div className="flex min-w-0 flex-col gap-6">
          {/* Hero + capacity, side by side */}
          <section aria-label="Available focus time" className="grid grid-cols-[minmax(0,1.08fr)_minmax(0,.92fr)] items-stretch gap-3.5 sm:gap-6">
            <div className="flex min-w-0 flex-col">
              <p className="text-[13px] text-fg-muted">Available focus time</p>
              <div className="mt-1 whitespace-nowrap text-[46px] font-semibold leading-[1.02] tracking-[-0.02em] text-fg sm:text-[76px]">
                <Odometer value={String(Math.floor(Math.round(available) / 60))} /><small className="text-[20px] font-medium text-fg-muted sm:text-[30px]">h</small>{" "}
                <Odometer value={String(Math.round(available) % 60)} /><small className="text-[20px] font-medium text-fg-muted sm:text-[30px]">m</small>
              </div>
              <p className="max-w-[34ch] text-[13px] leading-relaxed text-fg-muted sm:text-[15px]">
                {health.state === "wont-fit"
                  ? `${health.shortfallHours}h more than fits before ${health.deadlineLabel}. Something needs to move.`
                  : todayData
                    ? `After what is already placed. Your planning window runs to ${format(todayData.windowEnd, "HH:mm")}.`
                    : "After what is already placed."}
              </p>
              <div className="mt-auto flex flex-wrap gap-2 pt-4 sm:gap-2.5 sm:pt-5">
                <button type="button" className="btn btn-gold rounded-full px-4 sm:px-[18px]" onClick={() => document.getElementById("today-command")?.scrollIntoView({ behavior: "smooth", block: "center" })}>Plan my day</button>
                <button type="button" className="btn rounded-full px-4 sm:px-[18px]" onClick={() => setCreateTaskOpen(true)}>Add task</button>
                <button type="button" className="btn rounded-full px-4 sm:px-[18px]" onClick={() => { setCreateEventStart(new Date()); setCreateEventOpen(true); }}>Add event</button>
                <a href="/calendar" className="btn hidden rounded-full px-[18px] sm:inline-flex"><CalendarDays size={14} /> Import calendar</a>
              </div>
            </div>
            <div className="flex min-w-0 flex-col justify-center rounded-[18px] border border-[var(--border)] bg-[var(--surface)] p-3.5 sm:p-5" aria-label="Capacity breakdown">
              <div className="mb-3 flex h-2 gap-1 overflow-hidden rounded-full sm:mb-4" aria-hidden="true">
                <span className="rounded-full bg-[var(--gold)]" style={{ flexGrow: placed, flexBasis: 0, minWidth: placed ? 8 : 0 }} />
                <span className="rounded-full bg-[#45423c]" style={{ flexGrow: still, flexBasis: 0, minWidth: still ? 8 : 0 }} />
                {placed + still === 0 && <span className="flex-1 rounded-full bg-[#45423c]/50" />}
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-4">
                <CapacityStat value={fmtMinutes(placed)} label="Placed" />
                <CapacityStat value={fmtMinutes(still)} label="Still to place" divided />
                <CapacityStat value={todayData ? `${todayData.completed} of ${todayData.dayTasks.length}` : "—"} label="Done so far" divided />
              </div>
              <span className="sr-only">{Math.round((placed / barTotal) * 100)}% of today&apos;s task time is placed.</span>
            </div>
          </section>

          <TodayTimeline now={now ?? new Date()} onCreateEvent={(start) => { setCreateEventStart(start); setCreateEventOpen(true); }} onFocusTask={(taskId) => setFocusTaskRequest(taskId)} />
        </div>

        <div className="flex min-w-0 flex-col gap-6">
          <WeeklyReviewCard />
          {!focusModeOpen && <FocusWidget requestedTaskId={focusTaskRequest} startRequest={focusStartRequest} onStartRequestHandled={(requestId) => setFocusStartRequest((request) => request?.requestId === requestId ? undefined : request)} />}
          <TodayTasksPanel onFocusTask={(taskId) => { setFocusTaskRequest(taskId); document.getElementById("today-focus")?.scrollIntoView({ behavior: "smooth", block: "center" }); }} />
          <div id="today-command">
            <TodayCommandPanel presentation="window" onStartFocus={(taskId, durationMinutes, eventId) => {
              setFocusTaskRequest(taskId);
              setFocusStartRequest({ taskId, durationMinutes, requestId: `${eventId}-${Date.now()}` });
            }} />
          </div>
        </div>
      </div>
    </div>
    <CreateTaskModal open={createTaskOpen} onOpenChange={setCreateTaskOpen} />
    <CreateEventModal open={createEventOpen} initialStart={createEventStart} onOpenChange={setCreateEventOpen} />
  </div>;
}

function CapacityStat({ value, label, divided = false }: { value: string; label: string; divided?: boolean }) {
  return <div className={divided ? "border-t border-[var(--border)] pt-2.5 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0" : undefined}>
    <b className="block text-[17px] font-semibold leading-tight tabular-nums text-fg sm:text-[20px]"><Odometer value={value} /></b>
    <span className="mt-0.5 block text-[12.5px] text-fg-muted">{label}</span>
  </div>;
}
