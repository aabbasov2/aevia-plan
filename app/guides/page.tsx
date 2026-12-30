import type { Metadata } from "next"; import Link from "next/link"; import { MarketingShell, Cta } from "@/components/marketing/MarketingShell";
export const metadata: Metadata = { title: "Guides for Working Students — Aevia Plan", description: "Practical guides for students who work: planning study around shifts, honest capacity maths, and what a rota-first planner must do.", alternates: { canonical: "/guides" }, openGraph: { title: "Guides for Working Students — Aevia Plan", description: "Planning study around shifts, capacity maths, rota-first planning.", url: "https://aeviaplan.com/guides", siteName: "Aevia Plan", type: "website", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }] }, twitter: { card: "summary_large_image", title: "Guides for Working Students", description: "Planning study around shifts, honestly.", images: ["/opengraph-image"] } };
const GUIDES: [string, string, string][] = [
  ["study-schedule-around-shifts", "How to plan your study schedule around work shifts", "Fixed blocks first, a worked week with the shortfall shown, and the replan protocol for when the rota changes."],
  ["how-many-hours-work-and-study", "How many hours can you work and still study?", "The 168-hour budget line by line, with worked budgets for 10, 20 and 30-hour jobs and the red flags of a week that does not fit."],
  ["planner-for-shift-workers-who-study", "Planner for shift workers who study", "The five jobs a rota-first planner must do — and why rota apps and meeting schedulers each stop halfway."],
];
export default function Page() {
  return <MarketingShell><section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8">
    <p className="text-[14px] font-medium text-gold">Guides</p>
    <h1 className="mt-5 max-w-3xl text-[42px] font-medium leading-[1.05] text-fg sm:text-[56px]">Guides for students who work</h1>
    <p className="mt-6 max-w-2xl text-[17px] leading-8 text-fg-muted">Written for the week you actually have: shifts, lectures, deadlines and a finite number of usable hours. Every guide shows its numbers.</p>
    <div className="mt-12 grid gap-10 border-t border-[var(--border)] pt-10 lg:grid-cols-3">{GUIDES.map(([slug, title, desc]) => <article key={slug}><h2 className="text-[20px] font-medium text-fg"><Link className="underline decoration-[var(--border)] underline-offset-4" href={`/guides/${slug}`}>{title}</Link></h2><p className="mt-3 text-[14px] leading-6 text-fg-muted">{desc}</p></article>)}</div>
    <p className="mt-12 max-w-2xl text-[15px] leading-7 text-fg-muted">Start with the tool: the free <Link className="text-gold underline" href="/capacity-checker">capacity checker</Link> runs these numbers on your own week, and the <Link className="text-gold underline" href="/best-ai-planner-for-working-students">planner comparison</Link> shows which tools do this for you.</p>
    <Cta />
  </section></MarketingShell>;
}
