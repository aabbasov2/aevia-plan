"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock3, Focus, Plus } from "lucide-react";
import { addDays, format, isSameDay, startOfDay, startOfWeek } from "date-fns";
import { useStore } from "@/lib/store";
import { EventEditorModal } from "@/components/calendar/EventEditorModal";
import { remainingMilliseconds } from "@/lib/focus-time";
import { findCalendarOverlaps } from "@/lib/calendar-conflicts";

function sameDay(iso: string, date: Date) {
  const d = new Date(iso);
  return d.getFullYear() === date.getFullYear() && d.getMonth() === date.getMonth() && d.getDate() === date.getDate();
}

type CalendarView = "day" | "week";

function fmtDuration(minutes: number) {
  if (minutes >= 12 * 60) return "all day";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h${m ? ` ${m}m` : ""}` : `${m}m`;
}

export function TodayTimeline({
  now = new Date(),
  onCreateEvent,
  onFocusTask,
}: {
  now?: Date;
  onCreateEvent?: (start: Date) => void;
  onFocusTask?: (taskId: string) => void;
}) {
  const [selectedDate, setSelectedDate] = useState(() => startOfDay(now));
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [showOverlapDetails, setShowOverlapDetails] = useState(false);
  const [view, setView] = useState<CalendarView>("day");
  const events = useStore((s) => s.events);
  const focusSession = useStore((s) => s.focusSession);
  const setFocusModeOpen = useStore((s) => s.setFocusModeOpen);
  const viewingToday = isSameDay(selectedDate, now);
  const visibleOverlaps = useMemo(() => {
    const start = view === "week" ? startOfWeek(selectedDate, { weekStartsOn: 1 }) : startOfDay(selectedDate);
    // Capped at 21 (20 rendered + truncation probe): overlap pairs explode
    // quadratically on a messy import and must never all render.
    return findCalendarOverlaps(events, start.getTime(), addDays(start, view === "week" ? 7 : 1).getTime(), 21);
  }, [events, selectedDate, view]);

  useEffect(() => {
    if (isSameDay(selectedDate, now) && selectedDate.getTime() !== startOfDay(now).getTime()) {
      setSelectedDate(startOfDay(now));
    }
  }, [now, selectedDate]);

  const weekStartDate = startOfWeek(selectedDate, { weekStartsOn: 1 });
  const weekDays = Array.from({ length: 7 }, (_, index) => addDays(weekStartDate, index));
  const viewingCurrentWeek = isSameDay(weekStartDate, startOfWeek(now, { weekStartsOn: 1 }));

  const { todays, featuredEvent, weekEvents } = useMemo(() => {
    const dayEvents = events.filter((event) => sameDay(event.start, selectedDate) && !event.cancelled).sort((a, b) => a.start.localeCompare(b.start));
    const week = events
      .filter((event) => !event.cancelled && new Date(event.start) >= weekStartDate && new Date(event.start) < addDays(weekStartDate, 7))
      .sort((first, second) => first.start.localeCompare(second.start));
    const featured = view === "week"
      ? week.find((event) => !viewingCurrentWeek || new Date(event.start).getTime() + event.durationMinutes * 60_000 > now.getTime())
      : dayEvents.find((event) => !viewingToday || new Date(event.start).getTime() + event.durationMinutes * 60_000 > now.getTime());
    return { todays: dayEvents, featuredEvent: featured, weekEvents: week };
    // weekStartDate is derived from selectedDate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, now, selectedDate, view, viewingCurrentWeek, viewingToday]);

  const dateLabel = view === "week"
    ? `${format(weekStartDate, "d MMM")} to ${format(addDays(weekStartDate, 6), "d MMM")}`
    : format(selectedDate, "EEE d MMM");

  const totalMinutes = todays.reduce((sum, event) => sum + Math.min(event.durationMinutes, 12 * 60), 0);
  const doneMinutes = todays.reduce((sum, event) => {
    const end = new Date(event.start).getTime() + event.durationMinutes * 60_000;
    return sum + (viewingToday && end <= now.getTime() ? Math.min(event.durationMinutes, 12 * 60) : 0);
  }, 0);
  const dayProgress = totalMinutes ? Math.round((doneMinutes / totalMinutes) * 100) : 0;
  const currentEvent = viewingToday ? todays.find((event) => {
    const start = new Date(event.start).getTime();
    return start <= now.getTime() && start + event.durationMinutes * 60_000 > now.getTime();
  }) : undefined;
  const nextAfterCurrent = currentEvent
    ? todays.find((event) => new Date(event.start).getTime() >= new Date(currentEvent.start).getTime() + currentEvent.durationMinutes * 60_000)
    : featuredEvent;

  function requestCreateEvent() {
    const start = new Date(selectedDate);
    if (viewingToday) {
      const nextHalfHour = Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30;
      start.setHours(Math.floor(nextHalfHour / 60), nextHalfHour % 60, 0, 0);
    } else {
      start.setHours(9, 0, 0, 0);
    }
    onCreateEvent?.(start);
  }

  let nowLineShown = false;

  return (
    <section id="today-timeline" aria-label="Day plan" className="relative overflow-hidden rounded-[22px] text-[#26231d] shadow-[inset_0_1px_0_rgba(255,255,255,.7),inset_0_0_0_1px_rgba(146,112,52,.35),0_24px_60px_rgba(0,0,0,.35)] [background:linear-gradient(155deg,#f3ead6_0%,#eadfc6_45%,#e2d3b4_100%)]">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 [background:repeating-linear-gradient(92deg,rgba(255,255,255,.025)_0_1px,transparent_1px_3px)]" />
      <div className="relative p-5 sm:p-[26px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13px] tracking-[0.22em]">Λ<b className="text-[#8a6420]">E</b>VIΛ</span>
          <span className="flex items-center gap-2 sm:gap-3.5">
            <span className="hidden text-[13px] text-[#6f675a] sm:inline">{dateLabel}</span>
            <span className="inline-flex gap-0.5 rounded-full border border-[rgba(38,35,29,.16)] bg-[rgba(38,35,29,.08)] p-[3px]" role="group" aria-label="Day or week view">
              {(["day", "week"] as CalendarView[]).map((option) => (
                <button key={option} type="button" onClick={() => setView(option)} aria-pressed={view === option} className={`rounded-full px-4 py-1.5 text-[13px] capitalize transition ${view === option ? "bg-[#26231d] font-semibold text-[#f3ead6]" : "text-[#6f675a] hover:text-[#26231d]"}`}>{option}</button>
              ))}
            </span>
            <span className="flex items-center gap-0.5">
              <button type="button" className="flex h-8 w-8 items-center justify-center rounded-full text-[#6f675a] transition hover:bg-[rgba(38,35,29,.08)] hover:text-[#26231d]" aria-label={view === "day" ? "Previous day" : "Previous week"} title={view === "day" ? "Previous day" : "Previous week"} onClick={() => setSelectedDate((date) => addDays(date, view === "day" ? -1 : -7))}><ChevronLeft size={16} /></button>
              <button type="button" className="flex h-8 w-8 items-center justify-center rounded-full text-[#6f675a] transition hover:bg-[rgba(38,35,29,.08)] hover:text-[#26231d]" aria-label={view === "day" ? "Next day" : "Next week"} title={view === "day" ? "Next day" : "Next week"} onClick={() => setSelectedDate((date) => addDays(date, view === "day" ? 1 : 7))}><ChevronRight size={16} /></button>
              {!viewingToday && <button type="button" className="rounded-full px-2 py-1 text-[12px] text-[#8a6420] transition hover:bg-[rgba(38,35,29,.08)]" onClick={() => setSelectedDate(startOfDay(now))}>Today</button>}
            </span>
          </span>
        </div>

        {viewingToday && focusSession?.kind === "focus" && (focusSession.status === "running" || focusSession.status === "paused") && (
          <div className="mt-4 flex items-center gap-2.5 rounded-xl bg-[rgba(138,100,32,.12)] px-4 py-2.5 text-[12px]">
            <Focus size={14} className="shrink-0 text-[#8a6420]" />
            <span className="min-w-0 flex-1 truncate">Focus underway{focusSession.taskTitle ? `: ${focusSession.taskTitle}` : ""}</span>
            <span className="shrink-0 tabular-nums text-[#6f675a]">{Math.floor(remainingMilliseconds(focusSession, now.getTime()) / 60_000)}m left</span>
            <button type="button" className="shrink-0 font-medium text-[#8a6420] underline-offset-2 hover:underline" onClick={() => setFocusModeOpen(true)}>{focusSession.status === "paused" ? "Return to Focus" : "Open Focus"}</button>
          </div>
        )}

        {visibleOverlaps.length > 0 && (
          <div className="mt-4 rounded-xl bg-[rgba(180,83,9,.10)] px-4 py-2.5">
            <button type="button" className="flex w-full items-center gap-2 text-left" aria-expanded={showOverlapDetails} onClick={() => setShowOverlapDetails((open) => !open)}>
              <AlertTriangle size={14} className="shrink-0 text-[#b45309]" />
              <span className="min-w-0 flex-1 text-[12px]">Aevia flagged {visibleOverlaps.length > 20 ? "at least 20" : visibleOverlaps.length} calendar overlap{visibleOverlaps.length === 1 ? "" : "s"}. Review schedule</span>
              <ChevronRight size={14} className={`text-[#6f675a] transition-transform ${showOverlapDetails ? "rotate-90" : ""}`} />
            </button>
            {showOverlapDetails && <ul className="mt-2 space-y-2">{visibleOverlaps.slice(0, 20).map((overlap) => <li key={overlap.key} className="rounded-lg bg-[rgba(255,255,255,.45)] px-3 py-2">
              <p className="text-[11px] text-[#b45309]">{format(new Date(overlap.start), "EEE, HH:mm")} to {format(new Date(overlap.end), "HH:mm")}, {overlap.severity}</p>
              <p className="mt-0.5 text-[12px]">{overlap.first.title} <span className="text-[#6f675a]">overlaps</span> {overlap.second.title}</p>
              <p className="mt-0.5 text-[11px] text-[#6f675a]">{overlap.recommendation}</p>
              <div className="mt-1.5 flex flex-wrap gap-3">
                <button type="button" className="text-[11px] font-medium text-[#8a6420] hover:underline" onClick={() => setSelectedEventId(overlap.first.id)}>Edit {overlap.first.title}</button>
                <button type="button" className="text-[11px] font-medium text-[#8a6420] hover:underline" onClick={() => setSelectedEventId(overlap.second.id)}>Edit {overlap.second.title}</button>
                <Link href="/calendar" className="ml-auto text-[11px] font-medium text-[#8a6420] hover:underline">Open calendar</Link>
              </div>
            </li>)}</ul>}
          </div>
        )}

        <div className="mt-7 sm:mt-8">
          <p className="text-[13px] text-[#6f675a]">
            {currentEvent
              ? `Now, until ${format(new Date(new Date(currentEvent.start).getTime() + currentEvent.durationMinutes * 60_000), "HH:mm")}`
              : featuredEvent
                ? viewingToday ? `Next, ${format(new Date(featuredEvent.start), "HH:mm")}` : format(new Date(featuredEvent.start), "EEEE, HH:mm")
                : viewingToday ? "The rest of today is open" : "Nothing placed on this day"}
          </p>
          <h2 className="mt-1 text-[26px] font-medium leading-tight sm:text-[30px]">
            {currentEvent?.title ?? featuredEvent?.title ?? (viewingToday ? "A clear stretch of day" : "An open day")}
          </h2>
          <p className="mt-1.5 text-[14px] text-[#8a6420]">
            {nextAfterCurrent && nextAfterCurrent.id !== currentEvent?.id
              ? `Then ${nextAfterCurrent.title} at ${format(new Date(nextAfterCurrent.start), view === "week" ? "EEE HH:mm" : "HH:mm")}`
              : todays.length ? "Nothing after this on the plan" : "Add a commitment, or let Aevia find time for a task"}
          </p>
        </div>

        {view === "week" ? (
          <div className="mt-[26px]" aria-label="Week view">
            {weekDays.map((day) => {
              const dayEvents = weekEvents.filter((event) => sameDay(event.start, day));
              const minutes = dayEvents.reduce((sum, event) => sum + Math.min(event.durationMinutes, 12 * 60), 0);
              const isToday = isSameDay(day, now);
              return <div key={day.toISOString()} className={`grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-3.5 rounded-[10px] border-t border-[rgba(38,35,29,.14)] px-2.5 py-3 text-[14px] sm:grid-cols-[86px_minmax(0,1fr)_auto] ${isToday ? "bg-[rgba(138,100,32,.10)]" : ""}`}>
                <button type="button" onClick={() => { setSelectedDate(startOfDay(day)); setView("day"); }} className="text-left" aria-label={`Open ${format(day, "EEEE, MMMM d")} in day view`}>
                  <b className="font-medium">{format(day, "EEE")}</b> <span className="text-[12.5px] text-[#6f675a]">{format(day, "d MMM")}</span>
                </button>
                <span className="min-w-0 truncate text-[#4c473c]">
                  {dayEvents.length ? dayEvents.slice(0, 4).map((event, index) => (
                    <span key={event.id}>{index > 0 && ", "}<button type="button" className="hover:underline" onClick={() => setSelectedEventId(event.id)}>{event.title}</button></span>
                  )) : "Nothing placed yet"}
                  {dayEvents.length > 4 && <span className="text-[#6f675a]">, +{dayEvents.length - 4} more</span>}
                </span>
                <span className="text-[13px] tabular-nums text-[#8a6420]">{minutes ? fmtDuration(minutes) : "open"}</span>
              </div>;
            })}
          </div>
        ) : todays.length === 0 ? (
          <div className="mt-[26px] flex flex-col items-start border-t border-[rgba(38,35,29,.14)] py-8">
            <Clock3 size={20} className="text-[#8a6420]" />
            <p className="mt-3 text-[15px]">A clear day is a useful starting point.</p>
            <p className="mt-1 text-[13px] text-[#6f675a]">Add a commitment or let Aevia find time for a task.</p>
            <button type="button" onClick={requestCreateEvent} className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#26231d] px-[18px] py-2.5 text-[14px] font-medium text-[#f3ead6] transition hover:bg-[#3a362c]"><Plus size={14} /> Add event</button>
          </div>
        ) : (
          <div className="mt-[26px]">
            {todays.map((event) => {
              const start = new Date(event.start);
              const end = new Date(start.getTime() + event.durationMinutes * 60_000);
              const done = viewingToday && end.getTime() <= now.getTime();
              const isCurrent = currentEvent?.id === event.id;
              const showNowLine = viewingToday && !nowLineShown && !done;
              if (showNowLine) nowLineShown = true;
              return <div key={event.id}>
                {showNowLine && <div className="my-1 flex items-center gap-2.5 text-[12px] font-semibold text-[#8a6420]" aria-label={`Current time ${format(now, "HH:mm")}`}>
                  <span aria-hidden="true" className="h-[1.5px] flex-1 bg-[#c79a3f]" />{format(now, "HH:mm")} now<span aria-hidden="true" className="h-[1.5px] flex-1 bg-[#c79a3f]" />
                </div>}
                <button type="button" onClick={() => setSelectedEventId(event.id)} className={`grid w-full grid-cols-[52px_minmax(0,1fr)_auto] items-center gap-3.5 border-t border-[rgba(38,35,29,.14)] px-2.5 py-3 text-left text-[14px] transition hover:bg-[rgba(138,100,32,.07)] ${isCurrent ? "-mx-2.5 rounded-[10px] bg-[rgba(138,100,32,.10)]" : "-mx-2.5 rounded-[10px]"} ${done ? "text-[#8a8272]" : ""}`} title={`${event.title}, ${format(start, "HH:mm")} to ${format(end, "HH:mm")}`}>
                  <time className={`tabular-nums ${isCurrent ? "font-bold text-[#8a6420]" : "text-[#6f675a]"}`}>{event.allDay ? "All day" : format(start, "HH:mm")}</time>
                  <span className={`min-w-0 truncate ${done ? "line-through" : ""}`}>{event.title}</span>
                  {done
                    ? <span className="grid h-5 w-5 place-items-center rounded-full bg-[#8a6420] text-[#f7efdb]"><Check size={11} strokeWidth={3} /></span>
                    : <span className="text-[12px] tabular-nums text-[#6f675a]">{isCurrent ? "now" : fmtDuration(event.durationMinutes)}</span>}
                </button>
              </div>;
            })}
            {viewingToday && !nowLineShown && todays.length > 0 && !currentEvent && doneMinutes > 0 && (
              <div className="my-1 flex items-center gap-2.5 text-[12px] font-semibold text-[#8a6420]" aria-label={`Current time ${format(now, "HH:mm")}`}>
                <span aria-hidden="true" className="h-[1.5px] flex-1 bg-[#c79a3f]" />{format(now, "HH:mm")} now<span aria-hidden="true" className="h-[1.5px] flex-1 bg-[#c79a3f]" />
              </div>
            )}
          </div>
        )}

        {view === "day" && featuredEvent && (
          <p className="mt-5 text-[14px]"><b className="font-semibold">Next action:</b>{" "}
            <button type="button" className="underline-offset-2 hover:underline" onClick={() => setSelectedEventId(featuredEvent.id)}>
              {currentEvent ? `finish ${currentEvent.title}` : `${featuredEvent.title} at ${format(new Date(featuredEvent.start), "HH:mm")}`}
            </button>
          </p>
        )}

        <div className="mt-6">
          <div className="mb-2 flex justify-between text-[13px] text-[#6f675a]">
            <span>{view === "week" ? "Week placed" : "Day progress"}</span>
            <span>{view === "week" ? fmtDuration(weekEvents.reduce((sum, event) => sum + Math.min(event.durationMinutes, 12 * 60), 0)) : `${dayProgress}%`}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[rgba(38,35,29,.14)]" role="progressbar" aria-valuenow={view === "week" ? undefined : dayProgress} aria-valuemin={0} aria-valuemax={100} aria-label="Day progress">
            <div className="h-full rounded-full bg-[linear-gradient(90deg,#8a6420,#c79a3f)] transition-[width] duration-500" style={{ width: `${view === "week" ? Math.min(100, weekEvents.length * 4) : dayProgress}%` }} />
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-[rgba(38,35,29,.14)] pt-4 text-[12px] text-[#6f675a]">
          <span>{view === "week" ? `${weekEvents.length} events this week` : `${todays.length} event${todays.length === 1 ? "" : "s"} ${viewingToday ? "today" : `on ${format(selectedDate, "EEE")}`}`}</span>
          <span className="flex items-center gap-4">
            <button type="button" onClick={requestCreateEvent} className="inline-flex items-center gap-1 font-medium text-[#8a6420] hover:underline"><CalendarPlus size={13} /> Add event</button>
            <Link href="/calendar" className="inline-flex items-center gap-0.5 font-medium text-[#8a6420] hover:underline">Open calendar <ChevronRight size={13} /></Link>
          </span>
        </div>
      </div>
      <EventEditorModal eventId={selectedEventId} onClose={() => setSelectedEventId(null)} onFocusTask={onFocusTask} />
    </section>
  );
}
