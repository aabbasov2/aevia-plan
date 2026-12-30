"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, format } from "date-fns";
import type { CalendarEvent } from "@/lib/types";

/**
 * Week overlay for the screenshot-import confirm step: candidate events
 * drawn as gold blocks over the target week, existing calendar events as
 * muted blocks behind them, so "approve" is a decision about a real week
 * rather than a list of rows. Read-only — editing happens in the rows.
 */

export type ImportOverlayCandidate = {
  id: string;
  title: string;
  date: string;
  startTime: string;
  durationMinutes: number;
  selected: boolean;
};

type PlacedBlock = {
  key: string;
  title: string;
  startMinutes: number;
  durationMinutes: number;
  candidate: boolean;
  dimmed: boolean;
};

const PX_PER_HOUR = 34;
const DEFAULT_START_HOUR = 7;
const DEFAULT_END_HOUR = 21;

export function ImportWeekOverlay({ candidates, existing }: {
  candidates: ImportOverlayCandidate[];
  existing: CalendarEvent[];
}) {
  const anchorMonday = useMemo(() => {
    const dated = candidates.filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.date)).map((item) => item.date).sort();
    return mondayOf(parseLocalDate(dated[0] ?? toLocalDateValue(new Date())));
  }, [candidates]);
  const [weekOffset, setWeekOffset] = useState(0);
  const weekStart = addDays(anchorMonday, weekOffset * 7);
  const days = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart, index)), [weekStart]);
  const dayKeys = days.map((day) => toLocalDateValue(day));
  const todayKey = toLocalDateValue(new Date());

  const { blocksByDay, allDayByDay, rangeStartMinutes, rangeEndMinutes } = useMemo(() => {
    const byDay = new Map<string, PlacedBlock[]>();
    const allDay = new Map<string, string[]>();
    let min = DEFAULT_START_HOUR * 60;
    let max = DEFAULT_END_HOUR * 60;
    const place = (dayKey: string, block: PlacedBlock) => {
      if (!dayKeys.includes(dayKey)) return;
      const list = byDay.get(dayKey) ?? [];
      list.push(block);
      byDay.set(dayKey, list);
      min = Math.min(min, Math.floor(block.startMinutes / 60) * 60);
      max = Math.max(max, Math.ceil((block.startMinutes + block.durationMinutes) / 60) * 60);
    };
    for (const event of existing) {
      if (event.cancelled) continue;
      const start = new Date(event.start);
      if (!Number.isFinite(start.getTime())) continue;
      const dayKey = toLocalDateValue(start);
      if (event.allDay) {
        const list = allDay.get(dayKey) ?? [];
        list.push(event.title);
        allDay.set(dayKey, list);
        continue;
      }
      place(dayKey, {
        key: `existing-${event.id}`,
        title: event.title,
        startMinutes: start.getHours() * 60 + start.getMinutes(),
        durationMinutes: Math.max(5, event.durationMinutes),
        candidate: false,
        dimmed: false,
      });
    }
    for (const item of candidates) {
      const startMinutes = parseTimeMinutes(item.startTime);
      if (startMinutes === null || !(item.durationMinutes >= 5)) continue;
      place(item.date, {
        key: `candidate-${item.id}`,
        title: item.title.trim() || "Untitled",
        startMinutes,
        durationMinutes: item.durationMinutes,
        candidate: true,
        dimmed: !item.selected,
      });
    }
    return {
      blocksByDay: byDay,
      allDayByDay: allDay,
      rangeStartMinutes: Math.max(0, min),
      rangeEndMinutes: Math.min(24 * 60, Math.max(max, min + 8 * 60)),
    };
  }, [candidates, existing, dayKeys]);

  const rangeHours = (rangeEndMinutes - rangeStartMinutes) / 60;
  const bodyHeight = rangeHours * PX_PER_HOUR;
  const hourMarks = Array.from({ length: rangeHours + 1 }, (_, index) => rangeStartMinutes + index * 60);

  return <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/35 p-3" aria-label="Week preview of imported events">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-1.5">
        <button type="button" className="btn h-7 w-7 p-0" onClick={() => setWeekOffset((value) => value - 1)} aria-label="Previous week"><ChevronLeft size={13} /></button>
        <span className="min-w-32 text-center text-[11px] text-fg">Week of {format(weekStart, "EEE, MMM d")}</span>
        <button type="button" className="btn h-7 w-7 p-0" onClick={() => setWeekOffset((value) => value + 1)} aria-label="Next week"><ChevronRight size={13} /></button>
        {weekOffset !== 0 && <button type="button" className="btn h-7 px-2 text-[10px]" onClick={() => setWeekOffset(0)}>Import week</button>}
      </div>
      <div className="flex items-center gap-3 text-[9px] text-fg-subtle">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-[var(--gold)] bg-[var(--gold)]/15" />From this screenshot</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-[var(--border)] bg-[var(--surface)]" />Already on your calendar</span>
      </div>
    </div>
    <div className="flex">
      <div className="relative w-7 shrink-0" style={{ height: bodyHeight }} aria-hidden="true">
        {hourMarks.map((minutes) => minutes % 120 === 0 && <span key={minutes} className="absolute right-1.5 -translate-y-1/2 text-[8px] text-fg-subtle" style={{ top: ((minutes - rangeStartMinutes) / 60) * PX_PER_HOUR }}>{formatHour(minutes)}</span>)}
      </div>
      <div className="grid min-w-0 flex-1 grid-cols-7">
        {days.map((day, index) => {
          const dayKey = dayKeys[index];
          const blocks = (blocksByDay.get(dayKey) ?? []).slice().sort((a, b) => a.startMinutes - b.startMinutes);
          const allDayTitles = allDayByDay.get(dayKey) ?? [];
          return <div key={dayKey} className={`border-l border-[var(--border)]/60 ${index === 0 ? "border-l-0" : ""}`}>
            <div className={`px-1 pb-1 text-center ${dayKey === todayKey ? "text-gold" : "text-fg-muted"}`}>
              <span className="block text-[9px] uppercase tracking-wide">{format(day, "EEE")}</span>
              <span className="block text-[11px] text-fg">{format(day, "d")}</span>
            </div>
            {allDayTitles.length > 0 && <div className="mx-0.5 mb-1 truncate rounded border border-[var(--border)] bg-[var(--surface)] px-1 py-0.5 text-[8px] text-fg-subtle" title={allDayTitles.join(", ")}>All day: {allDayTitles[0]}{allDayTitles.length > 1 ? ` +${allDayTitles.length - 1}` : ""}</div>}
            <div className="relative" style={{ height: bodyHeight }}>
              {hourMarks.slice(0, -1).map((minutes) => <span key={minutes} className="absolute inset-x-0 border-t border-[var(--border)]/40" style={{ top: ((minutes - rangeStartMinutes) / 60) * PX_PER_HOUR }} />)}
              {blocks.map((block) => <div key={block.key}
                className={`absolute inset-x-0.5 overflow-hidden rounded px-1 py-0.5 ${block.candidate
                  ? `border border-[var(--gold)] bg-[var(--gold)]/15 text-fg ${block.dimmed ? "border-dashed opacity-40" : ""}`
                  : "border border-[var(--border)] bg-[var(--surface)] text-fg-subtle"}`}
                style={{
                  top: ((block.startMinutes - rangeStartMinutes) / 60) * PX_PER_HOUR,
                  height: Math.max(16, (block.durationMinutes / 60) * PX_PER_HOUR - 2),
                }}
                title={`${block.title} · ${formatHour(block.startMinutes)} · ${block.durationMinutes} min`}>
                <span className="block truncate text-[8px] leading-3">{block.title}</span>
                <span className="block text-[8px] leading-3 opacity-75">{formatHour(block.startMinutes)}</span>
              </div>)}
            </div>
          </div>;
        })}
      </div>
    </div>
  </div>;
}

function parseLocalDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1);
}
function mondayOf(date: Date) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return monday;
}
function toLocalDateValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function parseTimeMinutes(value: string): number | null {
  const match = value.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}
function formatHour(minutes: number) {
  const hour = Math.floor(minutes / 60);
  const suffix = hour >= 12 ? "pm" : "am";
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}${suffix}`;
}
