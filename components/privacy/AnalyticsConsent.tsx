"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  analyticsConsent, completionEmission, minutesBucket,
  setAnalyticsConsent, track,
} from "@/lib/analytics";
import { isAuthRoute } from "@/lib/public-routes";
import { useStore } from "@/lib/store";

// First-party-only consent banner (2026-12-30): no third-party script is
// loaded on Accept or ever — events go to Aevia's own database only.
// Nothing is stored before a choice except removing legacy Plausible
// leftovers from older builds. Accept/Reject are equal size and weight.
export function AnalyticsConsent() {
  const [show, setShow] = useState(false);
  const grantedRef = useRef(false);
  const pathname = usePathname();
  // Anti-slop fix 2: on AuthShell routes the banner renders in-flow below
  // the stage (reserved layout space) instead of fixed over it.
  const onAuthRoute = isAuthRoute(pathname ?? "");
  useEffect(() => {
    // Legacy cleanup: an older build may have left a Plausible script tag
    // or ignore flag. Removing them is not tracking; loading them was.
    document.querySelector("script[data-aevia-analytics]")?.remove();
    try { localStorage.removeItem("plausible_ignore"); } catch { /* ignore */ }
    const check = () => {
      const c = analyticsConsent();
      grantedRef.current = c === "granted";
      setShow(!c);
      // No consent-cookie re-mint here: the cookie is minted only on
      // Accept/change, so consent really expires and re-asks yearly.
    };
    check();
    window.addEventListener("aevia-consent", check);
    return () => window.removeEventListener("aevia-consent", check);
  }, []);
  // Active session time: counts only visible+focused minutes WHILE
  // consent is granted. The timer does not run pre-consent, pre-consent
  // minutes are never accumulated or sent after a later Accept, and
  // withdrawal resets the counters. One interval/listener set for the
  // component's life — re-grant cannot duplicate listeners.
  useEffect(() => {
    let activeMs = 0, last = Date.now(), reported = 0;
    const tick = () => {
      const now = Date.now();
      if (grantedRef.current && document.visibilityState === "visible" && document.hasFocus()) {
        activeMs += now - last;
      }
      last = now;
    };
    const report = () => {
      tick();
      const mins = Math.floor(activeMs / 60000);
      if (grantedRef.current && mins > reported) {
        track("session_time", { active_minutes: mins - reported });
        reported = mins;
      }
    };
    const onConsent = () => {
      // Grant starts counting from now; withdraw/reject discards the
      // unreported remainder instead of sending it later.
      activeMs = 0; reported = 0; last = Date.now();
    };
    const iv = setInterval(tick, 15000);
    const onVis = () => { if (document.visibilityState === "hidden") report(); else last = Date.now(); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", report);
    window.addEventListener("aevia-consent", onConsent);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", report);
      window.removeEventListener("aevia-consent", onConsent);
    };
  }, []);

  // Missing emitters (item 19): task_completed / focus_session_completed
  // had no call site. Watch store transitions here (mounted once in the
  // root layout) instead of editing store.ts/planner. track() itself is
  // consent-gated. Fabrication guard (QA P2, wave-3): NO fixed-time
  // baseline — the previous snapshots are captured from the store at
  // mount (that snapshot IS the baseline, whenever cloud sync lands),
  // and completionEmission emits only observed transitions: a completed
  // id that appears from nowhere (cloud load / account switch / merge,
  // at any time) is suppressed, and bulk flips are dropped.
  useEffect(() => {
    const taskIds = () => new Set(useStore.getState().tasks.map((t) => t.id));
    const completedTasks = () =>
      new Set(useStore.getState().tasks.filter((t) => t.completed).map((t) => t.id));
    const focusIds = () => {
      const state = useStore.getState();
      return new Set([...state.focusHistory, ...(state.focusSession ? [state.focusSession] : [])]
        .map((session) => session.id));
    };
    const completedFocus = () => {
      const state = useStore.getState();
      const sessions = [...state.focusHistory, ...(state.focusSession ? [state.focusSession] : [])];
      return new Map(
        sessions
          .filter((session) => session.kind === "focus" && session.status === "completed")
          .map((session) => [session.id, session]),
      );
    };
    let prevAllTasks = taskIds();
    let prevTasks = completedTasks();
    let prevAllFocus = focusIds();
    let prevFocus = completedFocus();
    const unsubscribe = useStore.subscribe(() => {
      const nextAllTasks = taskIds();
      const nextTasks = completedTasks();
      const nextAllFocus = focusIds();
      const nextFocus = completedFocus();
      const taskEmission = completionEmission({
        previousAllIds: prevAllTasks, nextAllIds: nextAllTasks,
        previousCompletedIds: prevTasks, nextCompletedIds: nextTasks,
      });
      taskEmission.emit.forEach(() => track("task_completed"));
      const focusEmission = completionEmission({
        previousAllIds: prevAllFocus, nextAllIds: nextAllFocus,
        previousCompletedIds: new Set(prevFocus.keys()),
        nextCompletedIds: new Set(nextFocus.keys()),
      });
      for (const id of focusEmission.emit) {
        const session = nextFocus.get(id);
        // Actual focused time, not the planned duration: an
        // early-finished session must not report full minutes.
        const minutes = session ? Math.round(session.focusedMs / 60000) : 0;
        track("focus_session_completed", { minutes_bucket: minutesBucket(minutes) });
      }
      prevAllTasks = nextAllTasks; prevTasks = nextTasks;
      prevAllFocus = nextAllFocus; prevFocus = nextFocus;
    });
    // Activation flag deferred until consent (item 19): if the user
    // accepts after their first block already exists, emit then instead
    // of consuming/losing the flag pre-consent.
    const onGrant = () => {
      if (analyticsConsent() !== "granted") return;
      try {
        if (
          !localStorage.getItem("aevia-first-block-seen") &&
          useStore.getState().events.some(
            (e) => e.kind === "task" && e.origin === "aevia" && !e.cancelled,
          )
        ) {
          localStorage.setItem("aevia-first-block-seen", "1");
          track("first_block_seen");
        }
      } catch { /* analytics never blocks product */ }
    };
    window.addEventListener("aevia-consent", onGrant);
    return () => {
      unsubscribe();
      window.removeEventListener("aevia-consent", onGrant);
    };
  }, []);

  // Reserve page space while the banner shows so it never covers the
  // footer CTA at scroll-end (item 23); restored on choice/unmount.
  // Skipped on auth routes: there the banner is in-flow (its own layout
  // space IS the reservation), so extra body padding would double it.
  const bannerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!show || onAuthRoute || !bannerRef.current) return;
    const previous = document.body.style.paddingBottom;
    document.body.style.paddingBottom = `${bannerRef.current.offsetHeight + 24}px`;
    return () => { document.body.style.paddingBottom = previous; };
  }, [show, onAuthRoute]);

  if (!show) return null;
  return (
    // Item 23 placement: docked ABOVE the mobile bottom nav (+ safe-area
    // inset), compact card bottom-right on larger screens. Non-modal:
    // role=region, no trap. Anti-slop fix 2 (2026-12-31): force-dark
    // tokens everywhere — the banner previously resolved the page theme,
    // so on the hardcoded-charcoal auth screens under a light system
    // theme it rendered as a cream card and, being fixed bottom-right,
    // covered the auth form's exit links. On auth routes it now renders
    // in-flow below the 100dvh stage instead of fixed.
    <div ref={bannerRef} role="region" aria-label="Analytics consent" className={onAuthRoute
      ? "force-dark relative z-50 mx-auto my-4 w-[min(28rem,calc(100%-1.5rem))] rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-xl"
      : "force-dark fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-3 right-3 z-50 mx-auto max-w-md rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] p-4 shadow-xl sm:left-auto sm:right-5 md:bottom-[calc(1.25rem+env(safe-area-inset-bottom))]"}>
      <p className="text-sm text-fg">Help improve Aevia?</p>
      <p className="mt-1 text-[12px] leading-5 text-fg-muted">
        Optional first-party analytics only — no ads, no sale of data, no third-party trackers.
        Nothing loads or is stored unless you accept, and you can withdraw anytime in Settings.
        See <a className="text-gold underline" href="/privacy">Privacy Policy</a>.
      </p>
      <div className="mt-3 flex gap-2">
        <button className="btn h-10 flex-1 px-4" onClick={() => setAnalyticsConsent("granted")}>Accept analytics</button>
        <button className="btn h-10 flex-1 px-4" onClick={() => setAnalyticsConsent("denied")}>Reject</button>
      </div>
    </div>
  );
}
