"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays, CheckSquare2, Search } from "lucide-react";
import { format } from "date-fns";
import { useStore } from "@/lib/store";
import { isAnyDialogOpen } from "@/components/ui/useEscapeClose";
import { RailPill } from "./RailPill";

/**
 * Search (inventory §9.1/item 29): ⌘K must not steal focus from under an
 * open modal, and results must be keyboard-navigable (combobox pattern:
 * ArrowUp/Down move the active option, Enter opens it, Escape closes).
 */
export function SidebarSearch({ compact = false, variant }: { compact?: boolean; variant?: "panel" } = {}) {
  const tasks = useStore((state) => state.tasks);
  const events = useStore((state) => state.events);
  const router = useRouter();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return { tasks: [], events: [] };
    return {
      tasks: tasks.filter((task) => task.title.toLocaleLowerCase().includes(needle)).slice(0, 4),
      events: events.filter((event) => !event.cancelled && event.title.toLocaleLowerCase().includes(needle)).slice(0, 4),
    };
  }, [events, query, tasks]);
  const flat = useMemo(
    () => [
      ...matches.tasks.map((task) => ({ id: `task-${task.id}`, href: "/tasks" })),
      ...matches.events.map((event) => ({ id: `event-${event.id}`, href: "/calendar" })),
    ],
    [matches],
  );
  const hasResults = flat.length > 0;
  const showList = open && Boolean(query.trim());

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        // Never hijack focus out of a modal dialog.
        if (isAnyDialogOpen()) return;
        event.preventDefault();
        inputRef.current?.focus();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function onInputKeyDown(event: React.KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!hasResults) return;
      event.preventDefault();
      setOpen(true);
      setActive((current) => {
        const delta = event.key === "ArrowDown" ? 1 : -1;
        if (current < 0) return delta > 0 ? 0 : flat.length - 1;
        return (current + delta + flat.length) % flat.length;
      });
    } else if (event.key === "Enter" && showList && active >= 0 && flat[active]) {
      event.preventDefault();
      setOpen(false);
      router.push(flat[active].href);
    } else if (event.key === "Escape" && showList) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }

  const optionClass = (index: number) =>
    `flex items-center gap-2 rounded-lg px-2 py-2 text-[11px] text-fg hover:bg-[var(--surface-2)] ${active === index ? "bg-[var(--surface-2)]" : ""}`;

  if (compact && !open) return <button type="button" aria-label="Search tasks and calendar" onClick={() => { setOpen(true); window.setTimeout(() => inputRef.current?.focus(), 0); }} className="rail-pill text-fg-muted"><RailPill label="Search"><Search size={18} /></RailPill></button>;
  return <div className={variant === "panel" ? "relative" : compact ? "absolute left-[84px] top-[104px] z-50 w-[320px] max-w-[calc(100vw-100px)]" : "relative mx-3 mb-4"}>
    <div className="flex h-10 items-center gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 shadow-xl focus-within:border-[var(--ring)]">
      <Search size={14} className="shrink-0 text-fg-muted" />
      <input
        ref={inputRef} value={query}
        role="combobox" aria-expanded={showList} aria-controls={listId}
        aria-activedescendant={showList && active >= 0 && flat[active] ? `${listId}-${flat[active].id}` : undefined}
        aria-autocomplete="list"
        onChange={(event) => { setQuery(event.target.value); setOpen(true); setActive(-1); }}
        onKeyDown={onInputKeyDown}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 150)}
        className="min-w-0 flex-1 bg-transparent text-[11px] text-fg outline-none placeholder:text-fg-muted"
        placeholder="Search anything…" aria-label="Search tasks and calendar"
      />
      <kbd className="hidden rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[9px] text-fg-subtle lg:inline">⌘ K</kbd>
    </div>
    {showList && <div id={listId} role="listbox" aria-label="Search results" className="absolute left-0 right-0 top-12 z-50 max-h-[360px] overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-2 shadow-2xl">
      {!hasResults ? <p className="px-2 py-3 text-[11px] text-fg-muted">No matching tasks or events.</p> : <>
        {matches.tasks.length > 0 && <ResultGroup label="Tasks">{matches.tasks.map((task, index) => <Link key={task.id} id={`${listId}-task-${task.id}`} role="option" aria-selected={active === index} href="/tasks" onClick={() => setOpen(false)} onMouseEnter={() => setActive(index)} className={optionClass(index)}><CheckSquare2 size={13} className="shrink-0 text-gold" /><span className="min-w-0 flex-1 truncate">{task.title}</span><span className="text-[9px] text-fg-subtle">{task.completed ? "Done" : task.deadline ? format(new Date(task.deadline), "MMM d") : "Task"}</span></Link>)}</ResultGroup>}
        {matches.events.length > 0 && <ResultGroup label="Calendar">{matches.events.map((event, index) => { const flatIndex = matches.tasks.length + index; return <Link key={event.id} id={`${listId}-event-${event.id}`} role="option" aria-selected={active === flatIndex} href="/calendar" onClick={() => setOpen(false)} onMouseEnter={() => setActive(flatIndex)} className={optionClass(flatIndex)}><CalendarDays size={13} className="shrink-0 text-[#e67b89]" /><span className="min-w-0 flex-1 truncate">{event.title}</span><span className="text-[9px] text-fg-subtle">{format(new Date(event.start), "MMM d, HH:mm")}</span></Link>; })}</ResultGroup>}
      </>}
    </div>}
  </div>;
}

function ResultGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return <div className="mb-1 last:mb-0" role="group" aria-label={label}><p className="px-2 pb-1 pt-1 text-[9px] uppercase tracking-wider text-fg-subtle" aria-hidden="true">{label}</p>{children}</div>;
}
