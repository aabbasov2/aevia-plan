"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { makeIntent, saveIntent } from "@/lib/intent";

// Restored trial / "test how it works": no account, real capacity math,
// flexible lunch break window, then carries the task into signup -> onboarding.
export default function TrialPage() {
  const [task, setTask] = useState("Finish my essay");
  const [hours, setHours] = useState(5);
  const [shiftEnd, setShiftEnd] = useState(15);
  const [lunchMins, setLunchMins] = useState(45);
  const plan = useMemo(() => {
    const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
    let left = hours * 60; const rows: { day: string; text: string }[] = [];
    for (const day of days) {
      if (left <= 0) break;
      const lunchStart = Math.min(14.25, Math.max(11.5, shiftEnd - 2)); // flexible: after shift pressure, inside 11:30–15:00
      const start = Math.max(shiftEnd, lunchStart + lunchMins / 60 + 0.25);
      const block = Math.min(90, left); left -= block;
      const fmt = (h: number) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
      rows.push({ day, text: `Shift till ${fmt(shiftEnd)} · flexible lunch break ${fmt(lunchStart)} (${lunchMins}m) · ${task || "Your task"} ${fmt(start)} (${block}m)` });
    }
    return { rows, left };
  }, [task, hours, shiftEnd, lunchMins]);
  return <main className="mx-auto min-h-screen max-w-4xl px-5 py-10 text-fg">
    <AeviaWordmark size="md" />
    <h1 className="mt-10 text-[40px] font-medium leading-tight">Test how Aevia works</h1>
    <p className="mt-3 max-w-[60ch] text-fg-muted">No account. Give Aevia one real task and your shift end — it places work in real capacity, with lunch flexing around your day instead of fixed at 13:00.</p>
    <div className="mt-8 grid gap-4 sm:grid-cols-2">
      <label className="text-sm">What needs time?<input value={task} onChange={e=>setTask(e.target.value)} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      <label className="text-sm">Hours needed<input type="number" min={1} max={40} value={hours} onChange={e=>setHours(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      <label className="text-sm">Shift ends (hour)<input type="number" min={8} max={20} value={shiftEnd} onChange={e=>setShiftEnd(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      <label className="text-sm">Lunch length
        <select value={lunchMins} onChange={e=>setLunchMins(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3">{[30,45,60].map(m=><option key={m} value={m}>{m} min</option>)}</select></label>
    </div>
    <section aria-live="polite" className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="font-medium">Your trial plan</h2>
      <ul className="mt-4 divide-y divide-[var(--border)]">{plan.rows.map(r=><li key={r.day} className="py-3 text-sm"><b className="text-gold">{r.day}</b> — {r.text}</li>)}</ul>
      <p className="mt-3 text-sm text-fg-muted">{plan.left>0?`${plan.left} minutes still needs time — Aevia would say so honestly, not stack it.`:"It fits, with lunch and buffer protected."}</p>
    </section>
    <div className="mt-8 flex flex-wrap gap-3">
      <Link href="/signup?next=/onboarding" className="btn btn-gold h-12 px-5" onClick={()=>{const i=makeIntent(task,"trial",{durationMinutes:hours*60}); if(i) saveIntent(i);}}>Keep this plan — create account</Link>
      <Link href="/signin" className="btn h-12 px-5">I already have an account</Link>
    </div>
    <p className="mt-4 text-[12px] text-fg-subtle">Students: first semester free, never auto-charged. No card to start.</p>
  </main>;
}
