"use client";
import { useEffect, useState } from "react";
// Minimal toast (Patch 1B): one at a time, aria-live polite, 8s,
// optional action (Undo / Find time), reduced-motion safe (no animation class).
export type ToastData = { message: string; actionLabel?: string; onAction?: () => void };
let listener: ((t: ToastData) => void) | null = null;
export function showToast(t: ToastData) { listener?.(t); }
export function ToastHost() {
  const [toast, setToast] = useState<ToastData | null>(null);
  useEffect(() => {
    listener = (t) => setToast(t);
    return () => { listener = null; };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 8000);
    return () => window.clearTimeout(id);
  }, [toast]);
  if (!toast) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-20 left-1/2 z-[90] flex w-[min(440px,calc(100vw-2rem))] -translate-x-1/2 items-center gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 text-[13px] text-fg shadow-elev md:bottom-6">
      <span className="flex-1">{toast.message}</span>
      {toast.actionLabel && toast.onAction && (
        <button type="button" className="btn btn-gold h-8 shrink-0 px-3 text-[12px]" onClick={() => { toast.onAction?.(); setToast(null); }}>{toast.actionLabel}</button>
      )}
      <button type="button" aria-label="Dismiss" className="btn btn-ghost h-8 w-8 shrink-0 p-0" onClick={() => setToast(null)}>×</button>
    </div>
  );
}
export function outcomeMessage(outcome: { scheduledMinutes: number; unscheduledMinutes: number; reason?: string; placedBlocks: Array<{ start: string; durationMinutes: number }> }): string {
  const fmt = (m: number) => m >= 60 ? `${Math.round(m / 6) / 10}h`.replace(".0h", "h") : `${m}m`;
  if (outcome.reason === "deadline-passed") return "That deadline has passed, so nothing was placed. It's saved in To schedule — pick a new deadline to place it.";
  if (outcome.scheduledMinutes > 0 && outcome.unscheduledMinutes === 0 && outcome.placedBlocks[0]) {
    const d = new Date(outcome.placedBlocks[0].start);
    return `Placed ${d.toLocaleDateString([], { weekday: "short" })} ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${fmt(outcome.scheduledMinutes)}`;
  }
  if (outcome.scheduledMinutes > 0) return `Placed ${fmt(outcome.scheduledMinutes)} this week · ${fmt(outcome.unscheduledMinutes)} still needs time`;
  return "Couldn't find room this week — it's in To schedule";
}
