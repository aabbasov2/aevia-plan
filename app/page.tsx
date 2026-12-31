import type { Metadata } from "next";
import Link from "next/link";
import { CalendarCheck2 } from "lucide-react";
import { AeviaWordmark } from "@/components/brand/AeviaWordmark";

export const metadata: Metadata = {
  alternates: { canonical: "/", languages: { en: "/", et: "/et", "x-default": "/" } },
};

const steps = [
  { title: "Say what needs to happen", body: "Add tasks in plain language, with deadlines and realistic effort." },
  { title: "Aevia finds the when", body: "Your fixed commitments and actual capacity shape a plan that can fit." },
  { title: "Recover when life changes", body: "A meeting runs long or energy drops. Review a calmer replan before anything moves." },
];

const schedule = [
  ["07:00", "Work shift", "4h"],
  ["11:30", "Finish project brief", "90m"],
  ["13:00", "Reply to priority messages", "30m"],
  ["13:30", "Lunch", "45m"],
  ["15:00", "Study session", "60m"],
];

export default function HomePage() {
  return (
    <main id="main-content" tabIndex={-1} className="force-dark min-h-screen overflow-hidden bg-[var(--bg)] text-[var(--fg)]">
      <header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-6 sm:px-8">
        <AeviaWordmark size="md" />
        <nav aria-label="Primary" className="flex items-center gap-2">
          <Link href="/for-working-students" className="btn btn-ghost hidden sm:inline-flex">Working students</Link><Link href="/pricing" className="btn btn-ghost hidden sm:inline-flex">Pricing</Link><Link href="/capacity-checker" className="btn btn-ghost hidden md:inline-flex">Capacity checker</Link><Link href="/signin" className="btn btn-ghost">Sign in</Link>
          <Link href="/signup" className="btn btn-gold">Create account</Link>
        </nav>
      </header>

      <section className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-10 sm:px-8 lg:grid-cols-[1.05fr_0.95fr] lg:pb-24 lg:pt-16">
        <div>
          <h1 className="max-w-2xl text-[44px] font-medium leading-[1.04] tracking-[-0.02em] text-fg sm:text-[64px]">
            You know the what.<br />Aevia finds the when.
          </h1>
          <p className="mt-6 max-w-xl text-[17px] leading-8 text-fg-muted">
            Work shifts, classes, deadlines, life. Aevia Plan, an AI planner and calendar for working students in Estonia and Europe, turns everything you need to do into a realistic plan — and keeps it useful when the day changes.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/signup" className="btn btn-gold h-12 px-5 text-[14px]">Start planning</Link>
            <Link href="/trial" className="btn h-12 px-5 text-[14px]">Test how it works</Link>
          </div>
          <p className="mt-4 text-[12px] text-fg-subtle">No card required. Try the planner first, no account needed.</p>
        </div>

        <div className="card-raised relative p-5 shadow-elev sm:p-6" aria-label="Example Aevia day plan">
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-[12px] font-medium text-fg-muted">Today</p>
              <h2 className="mt-2 text-[22px] font-medium text-fg">A day that can actually fit.</h2>
            </div>
            <span className="chip shrink-0"><CalendarCheck2 size={13} className="text-emerald-300" /> On track</span>
          </div>
          <div className="mt-6 divide-y divide-[var(--border)] border-y border-[var(--border)]">
            {schedule.map(([time, title, duration]) => (
              <div key={`${time}-${title}`} className="flex items-center gap-4 px-1 py-3.5">
                <time className="w-11 shrink-0 font-mono text-[12px] text-gold">{time}</time>
                <span className="min-w-0 flex-1 truncate text-[14px] text-fg">{title}</span>
                <span className="text-[11px] text-fg-subtle">{duration}</span>
              </div>
            ))}
          </div>
          <p className="mt-5 text-[13px] leading-6 text-fg-muted">
            <span className="font-medium text-fg">Plan health:</span> 4h 15m of focused work, protected lunch, and buffer before your evening.
          </p>
        </div>
      </section>

      <section className="relative mx-auto max-w-6xl px-5 pb-20 sm:px-8" aria-label="How Aevia works">
        <div className="grid gap-10 border-t border-[var(--border)] pt-10 lg:grid-cols-[0.8fr_1.2fr]">
          <div>
            <h2 className="max-w-sm text-[28px] font-medium leading-tight text-fg">A plan built around the hours you actually have.</h2>
            <p className="mt-5 max-w-sm text-[14px] leading-6 text-fg-muted">
              Comparing tools first? Read our dated, honest rundown of the <Link href="/best-ai-planner-for-working-students" className="text-gold underline">best AI planners for working students</Link>.
            </p>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {steps.map(({ title, body }) => (
              <article key={title} className="grid gap-2 py-6 first:pt-0 sm:grid-cols-[0.9fr_1.1fr] sm:gap-8">
                <h3 className="text-[17px] font-medium text-fg">{title}</h3>
                <p className="text-[14px] leading-6 text-fg-muted">{body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <footer className="relative border-t border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-7 text-[12px] text-fg-subtle sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <span>© {new Date().getFullYear()} Aevia. Everything gets done. It&apos;s a matter of when.</span>
          <nav aria-label="Legal" className="flex gap-5">
            <Link href="/for-working-students" className="hover:text-fg">Working students</Link><Link href="/capacity-checker" className="hover:text-fg">Capacity checker</Link><Link href="/pricing" className="hover:text-fg">Pricing</Link><Link href="/compare" className="hover:text-fg">Compare</Link><Link href="/blog" className="hover:text-fg">Blog</Link><Link href="/guides" className="hover:text-fg">Guides</Link><Link href="/faq" className="hover:text-fg">FAQ</Link><Link href="/et" className="hover:text-fg">Eesti</Link><Link href="/privacy" className="hover:text-fg">Privacy</Link>
            <Link href="/terms" className="hover:text-fg">Terms</Link>
            <Link href="/accessibility" className="hover:text-fg">Accessibility</Link>
            <Link href="/signin" className="hover:text-fg">Sign in</Link>
          </nav>
        </div>
      </footer>
    </main>
  );
}
