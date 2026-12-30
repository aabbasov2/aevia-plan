"use client";

import { useMemo, useState } from "react";
import { addDays, format, isSameDay, startOfDay } from "date-fns";
import { CalendarPlus, MoreHorizontal, Play, Plus } from "lucide-react";
import { RingCheckbox } from "@/components/ui/transitions";
import { useStore } from "@/lib/store";
import { CreateTaskModal } from "@/components/tasks/CreateTaskModal";
import type { Task } from "@/lib/types";

export function TodayTasksPanel({ onFocusTask }: { onFocusTask?: (taskId: string) => void }) {
  const tasks = useStore((s) => s.tasks);
  const events = useStore((s) => s.events);
  const toggleComplete = useStore((s) => s.toggleComplete);
  const scheduleUnscheduledTask = useStore((s) => s.scheduleUnscheduledTask);
  const [createOpen, setCreateOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [scheduleMessages, setScheduleMessages] = useState<Record<string, string>>({});
  const now = useMemo(() => new Date(), []);
  const today = useMemo(() => startOfDay(now), [now]);
  const tomorrow = useMemo(() => addDays(today, 1), [today]);

  const groups = useMemo(() => {
    const nextEventByTask = new Map<string, Date>();
    events.filter((event) => !event.cancelled && event.taskId).forEach((event) => {
      const start = new Date(event.start);
      const existing = nextEventByTask.get(event.taskId!);
      if (!existing || start < existing) nextEventByTask.set(event.taskId!, start);
    });
    const anchor = (task: Task): Date | null => {
      if (task.completedAt && isSameDay(new Date(task.completedAt), today)) return today;
      const scheduled = nextEventByTask.get(task.id);
      if (scheduled && scheduled >= today) return startOfDay(scheduled);
      if (task.deadline) return startOfDay(new Date(task.deadline));
      return scheduled ? startOfDay(scheduled) : null;
    };
    const grouped: Array<{ label: string; tasks: Task[] }> = [
      { label: "Today", tasks: [] },
      { label: "Tomorrow", tasks: [] },
      { label: "Upcoming", tasks: [] },
    ];
    [...tasks].sort((a, b) => {
      if (Boolean(a.completed) !== Boolean(b.completed)) return a.completed ? 1 : -1;
      const aTime = anchor(a)?.getTime() ?? Infinity;
      const bTime = anchor(b)?.getTime() ?? Infinity;
      return aTime - bTime;
    }).forEach((task) => {
      const date = anchor(task);
      if (date && date <= today) grouped[0].tasks.push(task);
      else if (date && isSameDay(date, tomorrow)) grouped[1].tasks.push(task);
      else if (!task.completed) grouped[2].tasks.push(task);
    });
    return grouped;
  }, [events, tasks, today, tomorrow]);

  const empty = groups.every((group) => group.tasks.length === 0);

  return <>
    <section id="today-tasks" aria-label="Tasks by day" className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-medium text-fg">Tasks</h2>
        <button className="btn h-8 rounded-full px-3 text-[12px]" onClick={() => setCreateOpen(true)}><Plus size={13} /> Add task</button>
      </div>
      {empty ? (
        <div className="border-b border-[var(--border)] py-8">
          <p className="text-[14px] text-fg">Nothing waiting.</p>
          <p className="mt-1 text-[12px] text-fg-muted">Add a task and Aevia will help find room for it.</p>
        </div>
      ) : groups.map((group) => group.tasks.length > 0 && (
        <div key={group.label}>
          <h3 className="mb-1 mt-6 text-[15px] font-medium text-fg first:mt-2">{group.label}</h3>
          <div>
            {group.tasks.slice(0, 6).map((task) => <TaskRow
              key={task.id}
              task={task}
              events={events}
              scheduleMessage={scheduleMessages[task.id]}
              onEdit={() => setEditingTask(task)}
              onToggle={() => toggleComplete(task.id)}
              onFocus={() => onFocusTask?.(task.id)}
              onSchedule={() => {
                const result = scheduleUnscheduledTask(task.id);
                setScheduleMessages((current) => ({
                  ...current,
                  [task.id]: result.scheduled ? "Added to your calendar" : "No available time found before the deadline",
                }));
              }}
            />)}
            {group.tasks.length > 6 && <p className="border-b border-[var(--border)] py-3 text-[12px] text-fg-muted">+{group.tasks.length - 6} more in {group.label.toLowerCase()}</p>}
          </div>
        </div>
      ))}
    </section>
    <CreateTaskModal open={createOpen} onOpenChange={setCreateOpen} />
    <CreateTaskModal open={Boolean(editingTask)} task={editingTask ?? undefined} onOpenChange={(open) => { if (!open) setEditingTask(null); }} />
  </>;
}

function TaskRow({ task, onToggle, events, onSchedule, onFocus, onEdit, scheduleMessage }: {
  task: Task;
  onToggle: () => void;
  events: ReturnType<typeof useStore.getState>["events"];
  onSchedule: () => void;
  onFocus: () => void;
  onEdit: () => void;
  scheduleMessage?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const sessions = events.filter((event) => event.taskId === task.id && !event.cancelled).sort((a, b) => a.start.localeCompare(b.start));
  const first = sessions.find((event) => new Date(event.start).getTime() + event.durationMinutes * 60_000 > Date.now()) ?? sessions[0];
  const duration = task.durationMinutes >= 60 ? `${Math.floor(task.durationMinutes / 60)}h${task.durationMinutes % 60 ? ` ${task.durationMinutes % 60}m` : ""}` : `${task.durationMinutes}m`;
  const focusedMinutes = Math.round((task.focusedMs ?? 0) / 60_000);
  const focusedSuffix = focusedMinutes >= 1 ? `, ${focusedMinutes}m focused` : "";
  const meta = task.completed
    ? task.completedAt ? `Done ${format(new Date(task.completedAt), "HH:mm")}${focusedSuffix}` : `Done${focusedSuffix}`
    : first
      ? `Placed ${format(new Date(first.start), "EEE HH:mm")}, ${duration}${sessions.length > 1 ? `, ${sessions.length} blocks` : ""}${focusedSuffix}`
      : task.deadline
        ? `Not placed yet, ${duration}, due ${format(new Date(task.deadline), "EEE d MMM")}${focusedSuffix}`
        : `Not placed yet, ${duration}${focusedSuffix}`;
  return <div className="grid grid-cols-[26px_minmax(0,1fr)_auto] items-center gap-2 border-b border-[var(--border)] py-3">
    <button className="flex h-6 w-6 items-center justify-center rounded-full text-fg-muted transition hover:text-gold" onClick={onToggle} aria-label={task.completed ? `Reopen ${task.title}` : `Complete ${task.title}`}>
      <RingCheckbox completed={Boolean(task.completed)} size={20} />
    </button>
    <div className="min-w-0">
      <div className={`truncate text-[14.5px] ${task.completed ? "text-fg-subtle line-through" : "text-fg"}`}>{task.title}</div>
      <div className="mt-0.5 truncate text-[12.5px] text-fg-subtle">
        {meta}
        {scheduleMessage && <span className={scheduleMessage.startsWith("Added") ? " text-emerald-400" : " text-[#e6a07d]"}> {scheduleMessage}</span>}
      </div>
    </div>
    <span className="flex items-center gap-1">
      {first && !task.completed && <time className="mr-1 hidden text-[13px] tabular-nums text-fg-muted sm:inline">{format(new Date(first.start), "HH:mm")}</time>}
      {!first && !task.completed && <button className="btn h-7 shrink-0 px-2 text-[10px]" onClick={onSchedule} title={`Find time for ${task.title}`}><CalendarPlus size={12} /> Schedule</button>}
      {!task.completed && <button type="button" className="today-icon-button h-9 w-9 shrink-0" aria-label={`Focus on ${task.title}`} title={`Focus on ${task.title}`} onClick={onFocus}><Play size={13} /></button>}
      <span className="relative shrink-0">
        <button type="button" className="today-icon-button h-9 w-9" aria-label={`More options for ${task.title}`} title="More options" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}><MoreHorizontal size={15} /></button>
        {menuOpen && <span role="menu" className="absolute right-0 top-full z-20 mt-1 block min-w-36 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1 shadow-xl">
          <button type="button" role="menuitem" style={{ "--stagger-i": 0 } as React.CSSProperties} className="stagger-item w-full rounded-lg px-3 py-2 text-left text-[12px] text-fg transition hover:bg-[var(--surface-2)]" onClick={() => { setMenuOpen(false); onEdit(); }}>Edit task</button>
        </span>}
      </span>
    </span>
  </div>;
}
