"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";
import { makeIntent, saveIntent } from "@/lib/intent";
import { buildTrialDemoPlan, formatDemoMinutes } from "@/lib/trial-demo";

// No-account demo / "test how it works" (route kept as /trial for existing links; not a Plus trial): real capacity math,
// flexible lunch break window, then carries the task into signup -> onboarding.
export default function TrialPage() {
  const [task, setTask] = useState("Finish my essay");
  const [hours, setHours] = useState(5);
  const [shiftEnd, setShiftEnd] = useState(15);
  const [lunchMins, setLunchMins] = useState(45);
  const plan = useMemo(() => buildTrialDemoPlan({ hours, shiftEndHour: shiftEnd, lunchMinutes: lunchMins }), [hours, shiftEnd, lunchMins]);
  const rows = plan.days.map((d) => ({
    day: d.day,
    text: `Shift till ${formatDemoMinutes(d.shiftEndMinutes)} · lunch break ${formatDemoMinutes(d.lunchStartMinutes)} (${d.lunchMinutes}m) · ${task || "Your task"} ${formatDemoMinutes(d.taskStartMinutes)} (${d.blockMinutes}m)`,
  }));
  return <div className="force-dark bg-[var(--bg)] text-[var(--fg)]"><main className="mx-auto min-h-screen max-w-4xl px-5 py-10 text-fg">
    <AeviaWordmark size="md" />
    <h1 className="mt-10 text-[40px] font-medium leading-tight">Test how Aevia works</h1>
    <p className="mt-3 max-w-[60ch] text-fg-muted">No account. Give Aevia one real task and your shift end — it places work in real capacity, with lunch moving after your shift instead of sitting inside it.</p>
    <div className="mt-8 grid gap-4 sm:grid-cols-2">
      <label className="text-sm">What needs time?<input value={task} onChange={e=>setTask(e.target.value)} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      <label className="text-sm">Hours needed<input type="number" min={1} max={40} value={hours} onChange={e=>setHours(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      <label className="text-sm">Shift ends (hour)<input type="number" min={8} max={20} value={shiftEnd} onChange={e=>setShiftEnd(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3" /></label>
      <label className="text-sm">Lunch length
        <select value={lunchMins} onChange={e=>setLunchMins(Number(e.target.value))} className="mt-2 w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] p-3">{[30,45,60].map(m=><option key={m} value={m}>{m} min</option>)}</select></label>
    </div>
    <section aria-live="polite" className="mt-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="font-medium">Your sample plan</h2>
      <ul className="mt-4 divide-y divide-[var(--border)]">{rows.map(r=><li key={r.day} className="py-3 text-sm"><b className="text-gold">{r.day}</b> — {r.text}</li>)}</ul>
      <p className="mt-3 text-sm text-fg-muted">{plan.leftoverMinutes>0?`${plan.leftoverMinutes} minutes still needs time — Aevia would say so honestly, not stack it.`:"It fits, with lunch and buffer protected."}</p>
    </section>
    <div className="mt-8 flex flex-wrap gap-3">
      <Link href="/signup?next=/onboarding" className="btn btn-gold h-12 px-5" onClick={()=>{const i=makeIntent(task,"trial",{durationMinutes:plan.totalMinutes,sessionMinutes:plan.sessionMinutes}); if(i) saveIntent(i);}}>Keep this plan — create account</Link>
      <Link href="/signin" className="btn h-12 px-5">I already have an account</Link>
    </div>
    <p className="mt-4 text-[12px] text-fg-subtle">Free includes 15 AI planning actions a month. Students: first month free, never auto-charged. Plus is paid from day one — there is no Plus trial.</p>
  </main></div>;
}
