"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { ChevronLeft, ChevronRight, Download } from "lucide-react";
import { useStore } from "@/lib/store";
import type { FocusArtifactStyle } from "@/lib/types";
import type { FocusSession } from "@/lib/focus-time";
import { artifactReveal } from "@/lib/focus-artifact-progress";
import { downloadFocusRecap } from "@/components/today/FocusArtifact";
import { Odometer, prefersReducedMotion } from "@/components/ui/transitions";

const WORLDS: Array<{ id: FocusArtifactStyle; name: string; description: string; growth: string; headline: string }> = [
  { id: "arc", name: "Arc", description: "Celestial gold. Sessions raise islands, complete the bridge and light new orbits.", growth: "Each finished session adds light, stone and orbit.", headline: "The arc is taking form" },
  { id: "skyline", name: "Skyline", description: "City at dusk. Sessions switch on towers, trains and river lights.", growth: "Each finished session switches on more of the city.", headline: "The city is lighting up" },
  { id: "terrain", name: "Terrain", description: "Living map. Sessions grow forests, rivers and contour paths across green hills.", growth: "Each finished session grows the landscape a little further.", headline: "The terrain is coming alive" },
  { id: "orbit", name: "Orbit", description: "Deep space. Sessions assemble the station, satellites and planetary ring.", growth: "Each finished session adds another piece to the station.", headline: "The station is assembling" },
];

const STAGES = [
  { name: "Sparse", pct: 0, text: "A faint outline in darkness. First light appears." },
  { name: "Formed", pct: 35, text: "The shape emerges and colour returns." },
  { name: "Rich", pct: 68, text: "Detail fills the scene. The world feels inhabited." },
  { name: "Complete", pct: 100, text: "The finished world. Monthly poster unlocked." },
];

function stageIndex(reveal: number) {
  if (reveal >= 1) return 3;
  if (reveal >= 0.68) return 2;
  if (reveal >= 0.35) return 1;
  return 0;
}

function stageImage(style: FocusArtifactStyle, stage: number, size: "hero" | "thumb" = "thumb") {
  if (style === "arc") return `/focus-world-v3/${size}/arc-stage${stage + 1}-${["sparse", "formed", "rich", "complete"][stage]}.webp`;
  return `/focus-world-v3/${size}/${style}.webp`;
}

function stageFilter(style: FocusArtifactStyle, stage: number) {
  if (style === "arc") return undefined;
  return ["brightness(.32) saturate(.35)", "brightness(.62) saturate(.65)", "brightness(.88) saturate(.9)", "none"][stage];
}

export default function FocusWorldPage() {
  const style = useStore((state) => state.focusArtifact);
  const setStyle = useStore((state) => state.setFocusArtifact);
  const focusHistory = useStore((state) => state.focusHistory);
  const focusSession = useStore((state) => state.focusSession);
  const tasks = useStore((state) => state.tasks);
  const [monthOffset, setMonthOffset] = useState(0);
  // Diorama layers mount only once a world is shown or intended (hover/focus),
  // so first paint loads just the selected world's resized hero art.
  const [loadedWorlds, setLoadedWorlds] = useState<ReadonlySet<FocusArtifactStyle>>(() => new Set());
  const worldRef = useRef<HTMLDivElement>(null);
  const sheenRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setLoadedWorlds((prev) => (prev.has(style) ? prev : new Set(prev).add(style)));
  }, [style]);
  const preloadWorld = (id: FocusArtifactStyle) =>
    setLoadedWorlds((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
  const selectWorld = (id: FocusArtifactStyle) => {
    preloadWorld(id);
    if (id !== style && !prefersReducedMotion()) {
      sheenRef.current?.animate(
        [{ transform: "translateX(-70%)" }, { transform: "translateX(70%)" }],
        { duration: 950, easing: "cubic-bezier(.22,1,.36,1)" },
      );
    }
    setStyle(id);
  };
  // Inertia tilt: pointer target eased toward in rAF, transform only.
  useEffect(() => {
    if (prefersReducedMotion()) return;
    let tx = 8, ty = -3, cx = 8, cy = -3, raf = 0;
    if (window.innerWidth < 760) { tx = cx = 3; ty = cy = -1; }
    const onMove = (e: PointerEvent) => {
      tx = (e.clientX / window.innerWidth - 0.5) * 17;
      ty = -(e.clientY / window.innerHeight - 0.5) * 9;
    };
    const loop = () => {
      cx += (tx - cx) * 0.055; cy += (ty - cy) * 0.055;
      if (worldRef.current) worldRef.current.style.transform = `rotateY(${cx}deg) rotateX(${cy}deg)`;
      raf = requestAnimationFrame(loop);
    };
    window.addEventListener("pointermove", onMove);
    raf = requestAnimationFrame(loop);
    return () => { window.removeEventListener("pointermove", onMove); cancelAnimationFrame(raf); };
  }, []);

  const completed = useMemo(() => {
    const byId = new Map<string, FocusSession>();
    [...focusHistory, ...(focusSession ? [focusSession] : [])].forEach((session) => {
      if (session.kind === "focus" && session.status === "completed") byId.set(session.id, session);
    });
    return [...byId.values()].sort((a, b) => b.startedAt - a.startedAt);
  }, [focusHistory, focusSession]);

  const month = useMemo(() => {
    const date = new Date();
    date.setDate(1);
    date.setHours(0, 0, 0, 0);
    date.setMonth(date.getMonth() + monthOffset);
    return date;
  }, [monthOffset]);

  const monthSessions = completed.filter((session) => {
    const date = new Date(session.startedAt);
    return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
  });
  const reveal = artifactReveal(monthSessions.length);
  const pct = Math.round(reveal * 100);
  const stage = stageIndex(reveal);
  const world = WORLDS.find((item) => item.id === style) ?? WORLDS[0];
  const focusMs = monthSessions.reduce((sum, session) => sum + session.focusedMs, 0);
  const focusedHours = (focusMs / 3_600_000).toFixed(1);
  const focusedLabel = focusMs >= 3_600_000 ? `${focusedHours}h` : `${Math.round(focusMs / 60_000)}m`;
  const tasksDone = tasks.filter((task) => task.completed && task.completedAt && new Date(task.completedAt).getFullYear() === month.getFullYear() && new Date(task.completedAt).getMonth() === month.getMonth()).length;
  const sessionsToComplete = Math.max(0, 40 - monthSessions.length);

  return <div className="min-h-screen bg-[var(--bg)]">
    <main className="mx-auto w-full max-w-[1440px] px-4 pb-14 pt-6 sm:px-6 sm:pt-8 xl:px-10">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[32px] font-medium leading-tight tracking-[-0.02em] text-fg sm:text-[42px]">Focus World</h1>
          <p className="mt-2 text-[15px] text-fg-muted">{format(month, "MMMM")} grows from the sessions you finish.</p>
        </div>
        <div className="flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
          <button type="button" aria-label="Previous month" disabled={monthOffset <= -24} onClick={() => setMonthOffset((n) => n - 1)} className="flex h-8 w-8 items-center justify-center rounded-full text-fg-muted transition hover:bg-[var(--surface-2)] hover:text-fg disabled:opacity-40"><ChevronLeft size={15} /></button>
          <span className="min-w-[118px] text-center text-[13px] font-medium text-fg">{format(month, "MMMM yyyy")}</span>
          <button type="button" aria-label="Next month" disabled={monthOffset >= 0} onClick={() => setMonthOffset((n) => n + 1)} className="flex h-8 w-8 items-center justify-center rounded-full text-fg-muted transition hover:bg-[var(--surface-2)] hover:text-fg disabled:opacity-40"><ChevronRight size={15} /></button>
        </div>
      </header>

      <section aria-label={`${world.name} world, stage ${stage + 1} of 4`} className="fw-hero">
        <div aria-hidden="true" className="fw-ghost">{world.name.toUpperCase()}</div>
        <div className="relative grid items-center gap-4 lg:grid-cols-[1.4fr_.6fr] lg:gap-9">
          <div className="fw-diorama">
            <div ref={worldRef} className="fw-world">
              <div aria-hidden="true" className="fw-base" />
              {(["fw-back", "", "fw-front"] as const).map((layer) => (
                <div key={layer || "mid"} aria-hidden="true" className={`fw-layer ${layer}`}>
                  {WORLDS.filter((item) => loadedWorlds.has(item.id)).map((item) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={item.id} src={stageImage(item.id, stage, "hero")} alt="" decoding="async"
                      className={item.id === style ? "on" : undefined}
                      style={{ filter: stageFilter(item.id, stage) }} />
                  ))}
                </div>
              ))}
              <div ref={sheenRef} aria-hidden="true" className="fw-sheen" />
              <div className="fw-chip fw-chip-a"><small>Sessions formed</small><strong>{monthSessions.length} {monthSessions.length === 1 ? "session" : "sessions"}</strong></div>
              <div className="fw-chip fw-chip-b"><small>Next reveal</small><strong>{sessionsToComplete ? `${sessionsToComplete} to complete` : "Poster unlocked"}</strong></div>
            </div>
          </div>
          <div className="relative z-[2] pb-2 lg:pb-0">
            <p className="text-[13px] font-bold uppercase tracking-[0.14em] text-gold">Your {format(month, "MMMM")} world</p>
            <h2 className="mt-2.5 text-[52px] font-medium leading-[1.02] tracking-[-0.02em] text-fg sm:text-[64px]">{world.name}</h2>
            <p className="mt-3 max-w-[42ch] text-[16px] leading-relaxed text-fg-muted sm:text-[17px]">
              {monthSessions.length ? world.headline : `${world.name} is waiting for first light`}. {world.growth}
            </p>
            <p className="mt-6 text-[64px] font-semibold leading-none tracking-[-0.03em] text-gold sm:text-[76px]"><Odometer value={`${pct}%`} /></p>
            <div className="mt-4 h-[9px] overflow-hidden rounded-full bg-[rgba(128,120,100,.28)]" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={`${world.name} ${pct}% formed`}>
              <div className="h-full rounded-full bg-[linear-gradient(90deg,#7a5a22,#d8b26a,#efd9a8)] transition-[width] duration-[900ms] ease-[cubic-bezier(.22,1,.36,1)]" style={{ width: `${pct}%` }} />
            </div>
            <div aria-hidden="true" className="mt-3 flex justify-between text-[13px] text-fg-muted">
              {STAGES.map((item, index) => <span key={item.name} className={index === stage ? "font-bold text-fg" : undefined}>{item.name}</span>)}
            </div>
            <p className="mt-5 leading-relaxed text-fg-muted">
              <b className="font-semibold text-fg">{monthSessions.length} {monthSessions.length === 1 ? "session" : "sessions"}</b> formed this world.{" "}
              {sessionsToComplete > 0
                ? <><b className="font-semibold text-fg">{sessionsToComplete} more</b> complete the monthly poster.</>
                : "Monthly poster unlocked."}
            </p>
          </div>
        </div>
      </section>

      <section aria-label={`How ${world.name} evolves`} className="mt-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <h3 className="text-[26px] font-medium tracking-[-0.02em] text-fg sm:text-[28px]">How {world.name} evolves</h3>
          <p className="text-[14px] text-fg-muted">The world itself changes as you focus.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {STAGES.map((item, index) => (
            <article key={item.name} className={`overflow-hidden rounded-[18px] border bg-[var(--surface)] ${index === stage ? "border-[var(--gold)]" : "border-[var(--border)]"}`} aria-current={index === stage ? "step" : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={stageImage(style, index)} alt={`${world.name} at the ${item.name.toLowerCase()} stage`} className="block aspect-[16/10] w-full object-cover" style={{ filter: stageFilter(style, index) }} loading="lazy" />
              <div className="p-3.5 sm:p-4">
                <p className="flex items-baseline justify-between gap-2 text-[16px] font-medium text-fg">{index + 1} · {item.name}<span className="text-[13px] tabular-nums text-gold">{item.pct}%</span></p>
                <p className="mt-1.5 text-[13px] leading-relaxed text-fg-muted">{item.text}</p>
                {index === stage && <p className="mt-2 text-[12px] font-medium text-gold">You are here</p>}
              </div>
            </article>
          ))}
        </div>
      </section>

      <section aria-label="Choose your world" className="mt-10">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
          <h3 className="text-[26px] font-medium tracking-[-0.02em] text-fg sm:text-[28px]">Four different worlds</h3>
          <p className="text-[14px] text-fg-muted">Different place, palette, and way of growing. Switch any time.</p>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
          {WORLDS.map((item) => {
            const selected = item.id === style;
            return <button key={item.id} type="button" aria-pressed={selected} data-selected={selected}
              onClick={() => selectWorld(item.id)}
              onMouseEnter={() => preloadWorld(item.id)} onFocus={() => preloadWorld(item.id)}
              className={`fw-pick rounded-[20px] border bg-[var(--surface)] p-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)] ${selected ? "border-[var(--gold)]" : "border-[var(--border)] hover:border-[var(--gold)]/50"}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/focus-world-v3/thumb/${item.id}.webp`} alt={`${item.name} artwork`} loading="lazy" decoding="async" className="block h-24 w-full rounded-[13px] object-cover sm:h-[120px]" />
              <span className="mx-1 mb-1 mt-3 block">
                <span className="flex items-baseline justify-between gap-2 text-[16px] font-medium text-fg">{item.name}{selected && <span className="text-[11px] font-bold tracking-wide text-gold">SELECTED</span>}</span>
                <span className="mt-0.5 block text-[13px] leading-relaxed text-fg-muted">{item.growth}</span>
              </span>
            </button>;
          })}
        </div>
      </section>

      {monthSessions.length > 0 && (
        <section aria-label="Recent sessions" className="mt-10">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
            <h3 className="text-[26px] font-medium tracking-[-0.02em] text-fg sm:text-[28px]">Recent sessions</h3>
            <p className="text-[14px] text-fg-muted">Each finished session leaves a tile behind.</p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
            {monthSessions.slice(0, 8).map((session) => (
              <article key={session.id} className="overflow-hidden rounded-[18px] border border-[var(--border)] bg-[var(--surface)]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/focus-world-v3/thumb/${style}.webp`} alt="" className="block aspect-[16/10] w-full object-cover" loading="lazy" />
                <div className="p-3.5">
                  <p className="truncate text-[14px] font-medium text-fg">{session.taskTitle ?? "Open focus session"}</p>
                  <p className="mt-1 text-[12.5px] text-fg-muted">{format(session.startedAt, "d MMM, HH:mm")} · {Math.max(1, Math.round(session.focusedMs / 60_000))} minutes</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <section aria-label={`${format(month, "MMMM")} in numbers`} className="mt-10 grid grid-cols-2 border-y border-[var(--border)] lg:grid-cols-4">
        <Stat value={String(monthSessions.length)} label="sessions" />
        <Stat value={focusedLabel} label="focused" divided />
        <Stat value={String(tasksDone)} label="tasks completed" divided />
        <Stat value={sessionsToComplete ? String(sessionsToComplete) : "Done"} label={sessionsToComplete ? "sessions to complete" : "world complete"} divided />
      </section>

      <section aria-label="Monthly recap downloads" className="mt-8 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-[20px] font-medium text-fg">{world.name} · {format(month, "MMMM yyyy")} recap</h3>
          <p className="mt-1 text-[13px] text-fg-muted">{monthSessions.length ? "Take this month's world with you." : "Finish a session this month to unlock the recap poster."}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="btn h-10 rounded-full px-4" href={`/focus-world-v3/${style}.webp`} download={`aevia-${style}-artwork.webp`}><Download size={14} /> Artwork only</a>
          <button type="button" className="btn h-10 rounded-full px-4 disabled:opacity-40" disabled={!monthSessions.length} onClick={() => downloadFocusRecap(style, month, monthSessions, focusedHours, tasksDone, "square")}><Download size={14} /> Square poster</button>
          <button type="button" className="btn btn-gold h-10 rounded-full px-4 disabled:opacity-40" disabled={!monthSessions.length} onClick={() => downloadFocusRecap(style, month, monthSessions, focusedHours, tasksDone, "portrait")}><Download size={14} /> Portrait poster</button>
        </div>
      </section>
    </main>
  </div>;
}

function Stat({ value, label, divided = false }: { value: string; label: string; divided?: boolean }) {
  return <div className={`p-5 sm:p-[22px] ${divided ? "border-l border-[var(--border)] max-lg:[&:nth-child(3)]:border-l-0" : ""}`}>
    <b className="block text-[28px] font-medium leading-tight tabular-nums text-fg">{value}</b>
    <span className="mt-1 block text-[13px] text-fg-muted">{label}</span>
  </div>;
}
