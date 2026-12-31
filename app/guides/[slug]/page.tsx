import type { Metadata } from "next"; import Link from "next/link"; import { notFound } from "next/navigation"; import { MarketingShell, Cta } from "@/components/marketing/MarketingShell";
import { serializeJsonLd } from "@/lib/json-ld";

type Section = { h: string; body: string[] };
type Guide = { title: string; description: string; intro: string; table?: { head: string[]; rows: string[][] }; sections: Section[]; faq: [string, string][]; links: [string, string][] };
const GUIDES: Record<string, Guide> = {
  "study-schedule-around-shifts": {
    title: "How to Plan Your Study Schedule Around Work Shifts (With a Worked Week)",
    description: "Fixed blocks first, honest capacity second: a worked week for a student with a 15-hour job and 12 hours of lectures — including the shortfall most guides hide, and what to do when the rota changes.",
    intro: "Plan study around shifts by fixing the immovable blocks first — shifts, lectures, sleep, commute, meals — then placing study only in the gaps of 45 minutes or more that remain, and checking the total against what your courses actually demand. If the numbers do not fit, change the inputs (hours, load, targets), not the arithmetic.",
    table: { head: ["Block", "Hours/week", "Notes"], rows: [["Work shifts", "15", "3 shifts, rota changes weekly"], ["Lectures and labs", "12", "Fixed by the university"], ["Sleep", "52.5", "7.5h a night — not negotiable"], ["Commute", "5", "Work and campus"], ["Meals and life admin", "14", "2h a day, honestly counted"], ["Usable gaps (45 min or more)", "11", "What is actually left for study"], ["Study demanded by courses", "17", "Roughly 1.5h per lecture hour this term"], ["Shortfall", "−6", "Shown, not hidden — see the four levers below"]] },
    sections: [
      { h: "Step 1: place the fixed blocks first", body: ["Shifts, lectures, sleep, commute and meals go on the week before any study does. This order matters: a plan built on an empty calendar always looks possible, and always collapses by Wednesday. Your rota is not an interruption to the plan — it is the frame of the plan."] },
      { h: "Step 2: count only usable gaps", body: ["Usable study hours are the gaps of 45 minutes or more that remain after lectures, shifts, commute, sleep and meals are placed — not the hours left in an empty calendar. Twenty-minute fragments between a lecture and a bus are not study time; counting them is how plans lie."] },
      { h: "Step 3: when the week does not fit, pull a real lever", body: ["In the worked week above, demand exceeds capacity by 6 hours. There are exactly four honest levers: swap or drop a shift, cap your work hours with your manager, lower a target (aim for a pass where a distinction is not required), or drop load (defer a module). A fifth option — sleeping less — is borrowing from next week at a high interest rate."] },
      { h: "Step 4: when the rota changes mid-week, replan, do not restart", body: ["Keep the fixed blocks that did not change, release the study blocks that collided, and re-place them into the new gaps in deadline order. Ten minutes of replanning beats abandoning the week. This is the step paper planners cannot do and the step Aevia Plan automates."] },
    ],
    faq: [
      ["How do I plan study around a part-time job?", "Fix shifts, lectures, sleep, commute and meals first; count the remaining gaps of 45 minutes or more as your real study capacity; place study in deadline order; and if demand exceeds capacity, reduce hours or load rather than pretending the week fits."],
      ["How many hours should I study if I work 15 hours a week?", "In the worked example here, a 15-hour job and 12 lecture hours leave about 11 usable study hours. If your courses demand more, the honest options are fewer work hours, a lighter module load, or lower targets — not less sleep."],
      ["What do I do when my shift changes at the last minute?", "Replan the affected days only: keep untouched blocks, move the collided study sessions into the next real gaps in deadline order, and drop the lowest-value session if no gap exists."],
    ],
    links: [["Run your own numbers in the free capacity checker", "/capacity-checker"], ["The planner built for this: Aevia Plan for working students", "/for-working-students"], ["Compare the best AI planners for working students", "/best-ai-planner-for-working-students"]],
  },
  "how-many-hours-work-and-study": {
    title: "How Many Hours Can You Work and Still Study? The Capacity Maths, Done Honestly",
    description: "The 168-hour budget walked through line by line, with three worked budgets for 10, 20 and 30-hour jobs — and the red flags that mean your week does not fit.",
    intro: "There is no universal safe number, because lectures, commute and course demand differ — but the maths is universal: a week holds 168 hours, and after sleep, lectures, work, commute and basic life, the gaps of 45 minutes or more that remain are your real study capacity. For many full-time students that means a job beyond roughly 20 hours a week starts eating the study time their courses demand.",
    table: { head: ["Job size", "Lectures", "Usable study gaps", "Typical verdict"], rows: [["10h/week", "12h", "~18h", "Fits for most courses, with slack for exam weeks"], ["20h/week", "12h", "~10h", "Tight: fits in term, breaks in exam season"], ["30h/week", "12h", "~2h", "Does not fit full-time study; something has to give"]] },
    sections: [
      { h: "The 168-hour budget, line by line", body: ["Start with 168. Sleep at 7.5 hours a night takes 52.5. Lectures and labs take what they take — 12 in our examples. Meals, washing, admin and a minimal social life honestly take about 2 hours a day, 14 a week. Commuting is real time: 5 hours a week is typical. What is left is not all study time — only the gaps of 45 minutes or more count, because shorter fragments rarely become focused work."] },
      { h: "The study-demand side of the equation", body: ["Universities quietly assume roughly 2–3 hours of independent study per lecture hour across a term, though many courses run closer to 1.5. Compare your usable gaps with the lower, honest end of that range for your actual modules. If demand beats capacity in a normal week, exam season will not save you — it will expose you."] },
      { h: "Red flags your week does not fit", body: ["You plan study in gaps shorter than 45 minutes. Sleep is the buffer you cut first. Every week needs a 'catch-up day' that never comes. Deadlines are met by all-nighters more than once a month. Any two of these mean the plan, not your discipline, is the problem."] },
    ],
    faq: [
      ["How many hours can I work and still study full-time?", "It depends on lectures and commute, but with 12 lecture hours and a typical commute, usable study gaps fall to about 10 hours at a 20-hour job and about 2 hours at a 30-hour job — below what most full-time courses demand. Around 10–15 hours of work is the range that fits most students."],
      ["What are usable study hours?", "Usable study hours are the gaps of 45 minutes or more that remain after lectures, shifts, commute, sleep and meals are placed — not the hours left in an empty calendar."],
      ["Should I count my commute as lost time?", "Count it as unavailable for focused study. Some people can do light revision on a train; count that as a bonus when it happens, never in the plan."],
    ],
    links: [["Check your own week with the free capacity checker", "/capacity-checker"], ["How to plan study around shifts, step by step", "/guides/study-schedule-around-shifts"], ["Aevia Plan for working students", "/for-working-students"]],
  },
  "planner-for-shift-workers-who-study": {
    title: "Planner for Shift Workers Who Study: What a Rota-First Planner Must Do",
    description: "Rota apps stop at displaying shifts and meeting schedulers assume the wrong fixed blocks. The five jobs a planner must do for a student whose rota changes every week.",
    intro: "A planner for shift workers who study must do five jobs: capture the rota without retyping it, hold classes and deadlines as fixed blocks, total your real capacity, say honestly when the week does not fit, and replan when the rota changes. Rota apps do the first job only; meeting schedulers assume your fixed blocks are meetings, which a student's are not.",
    sections: [
      { h: "Job 1: rota capture without retyping", body: ["Rotas arrive as a photo in a group chat, a PDF, or a printed sheet on a staff-room wall. If entering shifts takes longer than looking at them, the planner loses. Screenshot or ICS import is a requirement, not a feature — and the import must be checkable, because one wrong shift poisons the whole week."] },
      { h: "Job 2: classes and deadlines as first-class fixed blocks", body: ["Lectures do not move, and deadlines have weight: a 3,000-word essay is not a one-hour task. A rota-first planner treats classes as fixed like shifts, and spreads deadline effort across the days before it is due, in sessions that fit real gaps."] },
      { h: "Job 3: a capacity verdict, not a fuller calendar", body: ["The most valuable sentence a planner can say is 'this week does not fit.' Meeting schedulers will happily fill every gap and call it productivity. A student planner must total demanded study against usable gaps and show the shortfall while there is still time to swap a shift or renegotiate a deadline."] },
      { h: "Job 4: replan when the rota changes", body: ["Rotas change weekly, sometimes daily. The plan must rebuild around the new shifts without touching what did not change, and without your Sunday-evening hour of manual dragging. If replanning is manual, the planner is a display, not a planner."] },
      { h: "Job 5: respect the human constraints", body: ["Late shift into early lecture (clopening), post-shift fatigue, and sleep are planning inputs, not weaknesses. A planner that schedules deep study at 23:00 after a closing shift is technically valid and practically fiction."] },
    ],
    faq: [
      ["What is the best planner for shift workers who study?", "One built rota-first: Aevia Plan imports shifts from a screenshot or ICS, holds classes and deadlines as fixed blocks, checks capacity honestly, and replans when the rota changes. Students pay €24/semester after 1 free month, never auto-charged."],
      ["Why do not rota apps work for studying?", "Rota apps like Shift Work Calendar display your shifts well, but they stop there: no classes, no deadline effort, no study placement, no capacity check. Displaying the problem is not planning it."],
      ["Why do not Motion or Reclaim work for shift-working students?", "Both are built around professional meeting calendars: Motion auto-schedules tasks around meetings at $348/year, and Reclaim defends focus time from meetings. A student's fixed blocks are shifts and lectures, and the binding constraint is total capacity, not meeting density."],
    ],
    links: [["Aevia Plan for working students", "/for-working-students"], ["Best AI planners for working students, compared", "/best-ai-planner-for-working-students"], ["Reclaim alternative for students with shifts", "/compare/reclaim-alternative"]],
  },
};
export function generateStaticParams() { return Object.keys(GUIDES).map((slug) => ({ slug })); }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> { const { slug } = await params; const g = GUIDES[slug]; if (!g) return {}; return { title: g.title, description: g.description, alternates: { canonical: `/guides/${slug}` }, openGraph: { title: `${g.title} — Aevia Plan`, description: g.description, url: `https://aeviaplan.com/guides/${slug}`, siteName: "Aevia Plan", type: "article", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }] }, twitter: { card: "summary_large_image", title: g.title, description: g.description, images: ["/opengraph-image"] } }; }
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params; const g = GUIDES[slug]; if (!g) notFound();
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: g.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  return <MarketingShell><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqLd) }} /><section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8">
    <p className="text-[14px] font-medium text-gold">Guide</p>
    <h1 className="mt-5 max-w-3xl text-[40px] font-medium leading-[1.08] text-fg sm:text-[52px]">{g.title}</h1>
    <p className="mt-6 max-w-2xl text-[17px] leading-8 text-fg-muted">{g.intro}</p>
    {g.table ? <div className="mt-10 overflow-x-auto"><table className="w-full min-w-[640px] border-collapse text-left text-[14px] leading-6"><thead><tr className="border-b border-[var(--border)]">{g.table.head.map((h) => <th key={h} className="py-3 pr-4 font-medium text-fg">{h}</th>)}</tr></thead><tbody>{g.table.rows.map((r) => <tr key={r[0]} className="border-b border-[var(--border)]">{r.map((c, i) => i === 0 ? <th key={c} className="py-3 pr-4 font-medium text-fg">{c}</th> : <td key={c} className="py-3 pr-4 text-fg-muted">{c}</td>)}</tr>)}</tbody></table></div> : null}
    {g.sections.map((s) => <section key={s.h} className="mt-12 max-w-2xl"><h2 className="text-[24px] font-medium text-fg">{s.h}</h2>{s.body.map((p) => <p key={p.slice(0, 32)} className="mt-3 text-[15px] leading-7 text-fg-muted">{p}</p>)}</section>)}
    <nav aria-label="Keep going" className="mt-12 flex flex-col gap-3 text-[15px]">{g.links.map(([label, href]) => <Link key={href} className="text-gold underline" href={href}>{label}</Link>)}</nav>
    <Cta />
    <section className="mt-14 border-t border-[var(--border)] pt-10"><h2 className="text-[28px] font-medium text-fg">Common questions</h2>
      {g.faq.map(([q, a]) => <div key={q} className="border-b border-[var(--border)] py-5"><h3 className="text-[16px] font-medium text-fg">{q}</h3><p className="mt-2 max-w-2xl text-[14px] leading-6 text-fg-muted">{a}</p></div>)}
    </section>
    <p className="mt-6 text-[13px] text-fg-subtle">Written by Aevia Plan, updated December 2026. The worked numbers are examples with stated assumptions — run your own in the capacity checker.</p>
  </section></MarketingShell>;
}
