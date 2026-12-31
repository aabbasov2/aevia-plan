"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { CalendarDays, ChevronRight, Minimize2 } from "lucide-react";
import { format } from "date-fns";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { useStore } from "@/lib/store";
import { FocusWidget } from "./FocusWidget";
import { FocusProgressCard } from "./FocusArtifact";
import { FocusLandscape } from "./FocusLandscape";
import { expiryDelayMs, peekPersistedFocusSession, type PersistedFocusPeek } from "@/lib/focus-time";

function peekStoredFocusSession(): PersistedFocusPeek {
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key === "aevia-plan-store" || key?.startsWith("aevia-plan-store:")) {
        const peek = peekPersistedFocusSession(window.localStorage.getItem(key));
        if (peek) return peek;
      }
    }
  } catch { /* storage unavailable: fail safe */ }
  return null;
}

const isLive = (status: string | undefined) => status === "running" || status === "paused";

export function FocusExperienceOverlay() {
  const open = useStore((state) => state.focusModeOpen);
  const setOpen = useStore((state) => state.setFocusModeOpen);
  const session = useStore((state) => state.focusSession);
  const events = useStore((state) => state.events);
  const tasks = useStore((state) => state.tasks);
  const history = useStore((state) => state.focusHistory);
  const artifactStyle = useStore((state) => state.focusArtifact);
  const completeFocus = useStore((state) => state.completeFocus);
  const rootRef = useRef<HTMLDivElement>(null);
  const exitRef = useRef<HTMLButtonElement>(null);
  const reduceMotion = useReducedMotion();
  const [now, setNow] = useState(() => new Date());
  const nextEvent = useMemo(() => events.filter((event) => !event.cancelled && new Date(event.start).getTime() >= now.getTime()).sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())[0], [events, now]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Deadline-based expiry watcher. This overlay component is mounted by
  // AppShell on every app route (it renders nothing while closed), so a
  // running session completes at targetEndAt even when the FocusWidget
  // is unmounted (user navigated to Calendar/Tasks/…). Previously only
  // the mounted widget ticked, so sessions overran forever and blocked
  // new ones. One timeout to the deadline, re-armed on session change;
  // visibility return re-checks (timers throttle in background tabs).
  useEffect(() => {
    const delay = expiryDelayMs(session);
    if (delay === null) return;
    if (delay === 0) { completeFocus(); return; }
    const timer = window.setTimeout(() => completeFocus(), delay);
    const onVisibility = () => {
      if (!document.hidden && expiryDelayMs(useStore.getState().focusSession) === 0) completeFocus();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [session, completeFocus]);

  // Cross-tab freshness WITHOUT mid-session teardown (wave-3 QA):
  // another tab's write used to rehydrate unconditionally, and the
  // persisted merge forces focusModeOpen:false — so any other tab's
  // store write (or a visibility return) closed the immersive overlay
  // and could replace this tab's live session wholesale. Now:
  //  - while THIS tab holds a live session, a persisted write is only
  //    adopted when it carries the SAME session id (pause/complete/end
  //    of this session from another tab); a different/absent session
  //    is ignored, never adopted over the live one;
  //  - after an adopted rehydrate, focusModeOpen is restored when the
  //    session is still live and the overlay was open (the merge's
  //    forced false must not close it).
  useEffect(() => {
    const rehydratePreservingFocus = () => {
      const before = useStore.getState();
      const liveBefore = before.focusSession && isLive(before.focusSession.status)
        ? before.focusSession
        : null;
      const wasOpen = before.focusModeOpen;
      void Promise.resolve(useStore.persist.rehydrate()).then(() => {
        if (!liveBefore || !wasOpen) return;
        const after = useStore.getState();
        if (
          after.focusSession?.id === liveBefore.id &&
          isLive(after.focusSession.status) &&
          !after.focusModeOpen
        ) {
          after.setFocusModeOpen(true);
        }
      }).catch(() => {});
    };
    const syncFromAnotherTab = (event: StorageEvent) => {
      if ((event.key === "aevia-plan-store" || event.key?.startsWith("aevia-plan-store:"))
        && event.newValue !== event.oldValue) {
        const local = useStore.getState().focusSession;
        if (local && isLive(local.status)) {
          const incoming = peekPersistedFocusSession(event.newValue);
          if (!incoming || incoming.id !== local.id) return;
        }
        rehydratePreservingFocus();
      }
    };
    const onVisible = () => {
      if (document.hidden) return;
      const local = useStore.getState().focusSession;
      if (local && isLive(local.status)) {
        // Only adopt when storage still carries this session; a
        // foreign/absent persisted session must not close or replace
        // the live one on a mere tab switch.
        const stored = peekStoredFocusSession();
        if (!stored || stored.id !== local.id) return;
      }
      rehydratePreservingFocus();
    };
    window.addEventListener("storage", syncFromAnotherTab);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("storage", syncFromAnotherTab);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Persisted focusModeOpen must not reopen the immersive overlay on
  // reload when no session is live (completed/ended/none): that was a
  // trap with no start controls. A live running/paused session resumes.
  useEffect(() => {
    const closeIfStale = () => {
      const state = useStore.getState();
      const live = state.focusSession?.status === "running" || state.focusSession?.status === "paused";
      if (state.focusModeOpen && !live) state.setFocusModeOpen(false);
    };
    if (useStore.persist.hasHydrated()) closeIfStale();
    return useStore.persist.onFinishHydration(closeIfStale);
  }, []);

  // Dialog behaviour: focus Exit on open, restore focus on close, keep
  // Tab inside the overlay while it covers the app.
  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    exitRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !rootRef.current) return;
      const focusables = [...rootRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
      )].filter((el) => el.offsetParent !== null);
      if (!focusables.length) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [open ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (document.getElementById("focus-distraction")) {
          window.dispatchEvent(new Event("aevia:focus-capture-close"));
          return;
        }
        setOpen(false);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        document.querySelector<HTMLButtonElement>('[aria-keyshortcuts="Control+J Meta+J"]')?.click();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, setOpen]);

  const sessions = session ? [...history, session] : history;
  const startsIn = nextEvent ? Math.max(0, Math.ceil((new Date(nextEvent.start).getTime() - now.getTime()) / 60_000)) : null;
  const eventCountdown = startsIn === null ? "" : startsIn === 0 ? "Starting now" : startsIn === 1 ? "In 1 minute" : `In ${startsIn} minutes`;

  return <AnimatePresence initial={false}>
    {open && <motion.div
      key="aevia-focus-experience"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduceMotion ? 0.1 : 0.58, ease: [0.22, 1, 0.36, 1] }}
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[100] overflow-x-hidden overflow-y-auto [overscroll-behavior:contain] text-fg"
      style={{ backgroundColor: "#0b0b0d", backgroundImage: "radial-gradient(ellipse at 50% 43%, rgba(140, 91, 39, 0.08), transparent 56%)" }}
      aria-label="Focus mode"
    >
      <motion.div initial={reduceMotion ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduceMotion ? 0.1 : 0.9, delay: reduceMotion ? 0 : 0.12, ease: [0.22, 1, 0.36, 1] }}>
        <FocusLandscape style={artifactStyle} />
      </motion.div>
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 22, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -6, scale: 0.995 }}
        transition={{ duration: reduceMotion ? 0.1 : 0.72, delay: reduceMotion ? 0 : 0.04, ease: [0.22, 1, 0.36, 1] }}
        className="relative z-10 mx-auto flex min-h-dvh w-full flex-col px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-5 sm:px-8 sm:pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:pt-7 lg:px-12"
      >
        {/* Grid, not a flex row: the Next card used to sit inside the
            clock column at a fixed min(80vw,330px) width, so wordmark +
            exit + clock + card exceeded the mobile viewport and the
            card was clipped off the right edge (Aziz, 30 Dec 2026). On
            mobile the card now takes its own full-width row (inset by
            the container padding, title truncates); from sm it returns
            to the right column under the clock. */}
        <header className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-4">
          <div className="pt-1"><AeviaWordmark size="lg" /></div>
          <div className="flex items-start gap-3 sm:gap-5">
            <div className="pt-1"><button ref={exitRef} type="button" onClick={() => setOpen(false)} className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 text-[11px] text-white/50 transition hover:bg-white/[0.045] hover:text-white/85"><Minimize2 size={13}/> Exit focus</button></div>
            <div className="text-right">
              <p className="font-sans text-[27px] font-light leading-none tabular-nums tracking-[-0.035em] text-[#eee2d2] sm:text-[35px]">{format(now, "HH:mm")}</p>
              <p className="mt-1.5 text-[11px] text-white/55 sm:text-[13px]">{new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(now)}</p>
            </div>
          </div>
          <div className="col-span-2 flex min-h-[58px] w-full max-w-[330px] items-center gap-3 justify-self-end rounded-2xl border border-white/[0.11] bg-black/20 px-3.5 py-2.5 text-left backdrop-blur-sm sm:col-span-1 sm:col-start-2 sm:px-4">
            <CalendarDays size={22} strokeWidth={1.5} className="shrink-0 text-[#dfa657]" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] text-white/90">{nextEvent ? `Next: ${nextEvent.title}` : "No upcoming events"}</p>
              <p className="mt-1 truncate text-[10px] text-white/55">{nextEvent ? `Starts at ${format(new Date(nextEvent.start), "HH:mm")} · ${eventCountdown}` : "Your calendar is clear"}</p>
            </div>
            {nextEvent && <ChevronRight size={17} className="shrink-0 text-white/50" />}
          </div>
        </header>
        <main className="flex flex-1 flex-col justify-center py-4 sm:py-1">
          <FocusWidget immersive />
          {session?.status === "completed" && session.kind === "focus" && <motion.div initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduceMotion ? 0.12 : 0.65, delay: reduceMotion ? 0 : 0.14 }} className="mx-auto mt-1 w-full max-w-xl"><FocusProgressCard sessions={sessions} tasks={tasks}/></motion.div>}
        </main>
      </motion.div>
    </motion.div>}
  </AnimatePresence>;
}
