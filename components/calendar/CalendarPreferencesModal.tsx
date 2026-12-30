"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "@/lib/store";
import { formatHm } from "@/lib/time";
import type { PlannerPreferences } from "@/lib/types";
import { planningWeekStart } from "@/lib/planner";
import { useEscapeClose } from "@/components/ui/useEscapeClose";
import { Chip } from "@/components/ui/Chip";
import { showToast } from "@/components/ui/Toast";

const TIME_OPTIONS = Array.from({ length: 48 }, (_, index) => index * 30);
const BUFFER_OPTIONS = [0, 5, 10, 15, 20, 30];
const LUNCH_DURATIONS = [30, 45, 60, 90];

export function CalendarPreferencesModal({
  open,
  onOpenChange,
  weekStartMs,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  weekStartMs: number;
}) {
  const preferences = useStore((state) => state.plannerPreferences);
  const updatePlannerPreferences = useStore((state) => state.updatePlannerPreferences);
  const ensureLunchEvents = useStore((state) => state.ensureLunchEvents);
  const planWeek = useStore((state) => state.planWeek);
  const [draft, setDraft] = useState<PlannerPreferences>(preferences);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(preferences);
      setMessage(null);
    }
  }, [open, preferences]);

  useEscapeClose(open, () => onOpenChange(false));

  if (!open) return null;

  const overnight = draft.workEndMinutes < draft.workStartMinutes;
  function save() {
    if (draft.workEndMinutes === draft.workStartMinutes) {
      setMessage("Workday start and end cannot be the same time. An end earlier than the start means an overnight window ending the next day.");
      return;
    }
    if ((draft.lunchMode??"flexible")==="flexible" && ((draft.lunchWindowEndMinutes??900)-(draft.lunchWindowStartMinutes??690) < draft.lunchDurationMinutes)) { setMessage("Lunch window must be at least as long as lunch."); return; }
    if (draft.lunchMode==="fixed") {
      // Overnight-aware: measure lunch as an offset into the work window.
      const windowMinutes = (draft.workEndMinutes - draft.workStartMinutes + 1440) % 1440;
      const lunchOffset = (draft.lunchStartMinutes - draft.workStartMinutes + 1440) % 1440;
      if (lunchOffset + draft.lunchDurationMinutes > windowMinutes) { setMessage("Fixed lunch needs to fit inside your working hours."); return; }
    }
    updatePlannerPreferences(draft);
    const lunch = ensureLunchEvents(weekStartMs);
    if (lunch.noFitDays.length > 0) {
      const days = lunch.noFitDays.map((iso) => new Date(`${iso}T12:00:00`).toLocaleDateString([], { weekday: "short" })).join(", ");
      showToast({ message: `No lunch fits on ${days} — those days are fully booked around your lunch window, so no lunch block was placed.` });
    }
    if (weekStartMs === planningWeekStart(new Date()).getTime()) planWeek(weekStartMs);
    onOpenChange(false);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--overlay)] p-4 fade-in sm:p-6"
      onClick={() => onOpenChange(false)}
    >
      <div
        role="dialog" aria-modal="true" aria-label="Calendar preferences"
        className="card-raised max-h-[calc(100vh-2rem)] w-full max-w-lg overflow-y-auto p-5 fade-in sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <div className="wordmark text-[10px] text-fg-muted">PLANNING RULES</div>
            <h2 className="h2 mt-1 text-fg">Calendar preferences</h2>
          </div>
          <button className="btn btn-ghost h-8 w-8 p-0" onClick={() => onOpenChange(false)} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="space-y-5">
          <div>
            <div className="mb-2 wordmark text-[10px] text-fg-muted">WORKING HOURS</div>
            <div className="grid grid-cols-2 gap-3">
              <TimeField label="Start" value={draft.workStartMinutes} onChange={(value) => setDraft({ ...draft, workStartMinutes: value })} />
              <TimeField label="End" value={draft.workEndMinutes} onChange={(value) => setDraft({ ...draft, workEndMinutes: value })} />
            </div>
            <p className="mt-2 meta">{overnight
              ? `Overnight window: ${formatHm(draft.workStartMinutes)}–${formatHm(draft.workEndMinutes)} next day. Aevia plans into the night hours.`
              : "An end earlier than the start (e.g. 22:00–06:00) sets an overnight window ending the next day."}</p>
          </div>

          <div>
            <div className="mb-2 wordmark text-[10px] text-fg-muted">BUFFER BETWEEN EVENTS</div>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Buffer between events">
              {BUFFER_OPTIONS.map((minutes) => (
                <Chip key={minutes} selected={draft.bufferMinutes === minutes} className="px-3 py-1.5" onClick={() => setDraft({ ...draft, bufferMinutes: minutes })}>
                  {minutes === 0 ? "None" : `${minutes} min`}
                </Chip>
              ))}
            </div>
            <p className="mt-2 meta">Aevia keeps this space around meetings, lunch, and focus blocks.</p>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="mb-3 wordmark text-[10px] text-fg-muted">LUNCH — FLEXIBLE BY DEFAULT</div>
            <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Lunch mode">{(["flexible","fixed","off"] as const).map(m=><Chip key={m} selected={(draft.lunchMode??"flexible")===m} className="px-3 py-1.5 capitalize" onClick={()=>setDraft({...draft,lunchMode:m,lunchEnabled:m!=="off"})}>{m==="off"?"No lunch block":m}</Chip>)}</div>
            <div className="grid grid-cols-2 gap-3">
              {(draft.lunchMode??"flexible")==="flexible" ? <><TimeField label="Earliest" value={draft.lunchWindowStartMinutes??690} onChange={(value)=>setDraft({...draft,lunchWindowStartMinutes:value})} /><TimeField label="Latest end" value={draft.lunchWindowEndMinutes??900} onChange={(value)=>setDraft({...draft,lunchWindowEndMinutes:value})} /></> : <TimeField label="Starts" value={draft.lunchStartMinutes} onChange={(value) => setDraft({ ...draft, lunchStartMinutes: value })} />}
              <label>
                <span className="mb-1.5 block text-[11px] text-fg-muted">Duration</span>
                <select
                  className="input"
                  value={draft.lunchDurationMinutes}
                  onChange={(event) => setDraft({ ...draft, lunchDurationMinutes: Number(event.target.value) })}
                >
                  {LUNCH_DURATIONS.map((minutes) => <option key={minutes} value={minutes}>{minutes} min</option>)}
                </select>
              </label>
            </div>
            <p className="mt-3 meta">Flexible: Aevia finds a real gap inside your lunch window each day and moves it around shifts/meetings. Dragging it pins that day. Fixed keeps one time.</p>
          </div>
        </div>

        {message && <p className="mt-4 text-[12px] text-[#d39a76]">{message}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button className="btn" onClick={() => onOpenChange(false)}>Cancel</button>
          <button className="btn btn-gold" onClick={save}>Save preferences</button>
        </div>
      </div>
    </div>
  );
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label>
      <span className="mb-1.5 block text-[11px] text-fg-muted">{label}</span>
      <select className="input" value={value} onChange={(event) => onChange(Number(event.target.value))}>
        {TIME_OPTIONS.map((minutes) => <option key={minutes} value={minutes}>{formatHm(minutes)}</option>)}
      </select>
    </label>
  );
}
