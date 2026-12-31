import type { Metadata } from "next"; import Link from "next/link"; import { notFound } from "next/navigation"; import { MarketingShell, Cta } from "@/components/marketing/MarketingShell";
import { serializeJsonLd } from "@/lib/json-ld";

// Competitor facts checked on each vendor's own pricing page in December 2026
// (attack plan 2026-12-29 vendor checks; Calendly/Sunsama corroborated
// 2026-12-30). Prices change — every page carries the checked date, and the
// quarterly price re-check updates CHECKED + the figures together.
const CHECKED = "30 December 2026";
const AEVIA_PRICE = "Free €0 · Plus €9/month or €84/year · Student: 1 month free, then €24/semester, never auto-charged";
type Row = [string, string, string];
type Tool = { name: string; best: string; strength: string; gap: string; choose: string; priceFact: string; rows: Row[]; faq: [string, string][] };
const A = {
  shifts: "Yes — shifts and classes are fixed blocks; study is placed in the gaps",
  capacity: "Yes — calculates usable hours and says when a week does not fit",
  student: "Yes — Student €24/semester after 1 free month, never auto-charged",
};
function rows(price: string, free: string, builtFor: string, shifts: string, capacity: string, student: string): Row[] {
  return [
    ["Price", price, AEVIA_PRICE],
    ["Free plan", free, "Yes — €0 with 15 AI planning actions a month"],
    ["Built for", builtFor, "Working students juggling shifts, classes and deadlines"],
    ["Plans around work shifts", shifts, A.shifts],
    ["Capacity verdict", capacity, A.capacity],
    ["Student pricing", student, A.student],
  ];
}
const DATA: Record<string, Tool> = {
  "notion-alternative": {
    name: "Notion", best: "notes, docs and flexible databases",
    strength: "Notion is excellent for notes, wikis and custom systems you design yourself, and Notion Calendar is a clean free calendar viewer.",
    gap: "It is not a capacity-aware calendar planner: shifts, classes and deadline effort still need manual maths and upkeep, and Notion AI sits on the Business plan at team pricing.",
    choose: "Choose Notion for knowledge. Choose Aevia Plan when the question is when study fits around work.",
    priceFact: "Notion Calendar is free; Notion AI is only on the Business plan at $20/seat/month, and Education Plus is free but AI is trial-only.",
    rows: rows("Free; AI on Business $20/seat/month", "Yes — Notion and Calendar are free; AI is not", "Notes, docs and project databases", "No — you drag events yourself", "No — no capacity maths", "Education Plus free, but no student planner pricing"),
    faq: [
      ["Is Notion Calendar good for students with a job?", "Not as a planner. Notion Calendar shows your events well, but it does not place study around shifts, estimate deadline effort, or warn you when a week is over capacity — that maths stays manual."],
      ["How much does Notion cost compared with Aevia Plan?", "Notion and Notion Calendar are free, but Notion AI is only on the Business plan at $20/seat/month. Aevia Plan is free to start, Plus is €9/month or €84/year, and Student is €24/semester after 1 free month, never auto-charged."],
      ["What is the best Notion Calendar alternative for working students?", "A planner that treats shifts and classes as fixed blocks and places study in the real gaps — that is what Aevia Plan is built to do, with a capacity verdict when the week does not fit."],
    ],
  },
  "motion-alternative": {
    name: "Motion", best: "professionals and teams with meeting-heavy calendars",
    strength: "Motion is powerful auto-scheduling for work calendars and team projects, with mature task and project management.",
    gap: "Its pricing and positioning target professional budgets, not a student juggling shifts and classes: solo users pay the highest per-person price and there is no free plan.",
    choose: "Choose Motion if an employer pays. Choose Aevia Plan for student pricing and shift-aware capacity.",
    priceFact: "Motion Individuals Pro AI costs $348/year (solo, billed yearly) and has no free plan — checked on usemotion.com/pricing.",
    rows: rows("$29/month billed yearly ($348/year) solo; $49 monthly; no free plan", "No — 7-day trial with a card", "Professionals and teams with meeting-heavy calendars", "Partially — auto-schedules tasks, but around meetings, not rotas", "Partially — fills time; no honest 'this week does not fit' verdict for study load", "No student discount found on its pricing page"),
    faq: [
      ["Is Motion good for students with a job?", "Motion can auto-schedule study tasks, but it is built and priced for professionals: $348/year solo, no free plan, and its model centres on meetings rather than changing work rotas. Most working students are paying for team machinery they never use."],
      ["How much does Motion cost compared with Aevia Plan?", "Motion Individuals Pro AI is $348/year with no free plan (checked " + CHECKED + ", usemotion.com/pricing). Aevia Plan Plus is €84/year; its Student plan is €24/semester after 1 free month, never auto-charged."],
      ["What is a cheaper alternative to Motion for students?", "Aevia Plan: free to start, Student €24/semester after a free month, and Plus €84/year — with planning built around shifts, classes and deadlines instead of meetings."],
    ],
  },
  "reclaim-alternative": {
    name: "Reclaim", best: "defending focus time in a work Google Calendar",
    strength: "Reclaim is strong at protecting habits and focus blocks around meetings in a work calendar.",
    gap: "It is built around professional work calendars and meetings, less around classes, assignment effort and changing student shifts — students do not have meetings to defend, they have rotas.",
    choose: "Choose Reclaim for work-calendar defence. Choose Aevia Plan for study around shifts and deadlines.",
    priceFact: "Reclaim's free Lite plan plans only 1 week ahead; Starter is $10/seat/month billed yearly, with 50% off for 12 months for students.",
    rows: rows("Free Lite (1-week range); Starter $10/seat/month billed yearly", "Yes — Lite, limited to a 1-week planning range", "Professionals defending focus time in Google/Outlook calendars", "Partially — defends blocks around meetings, not rota-first planning", "No — protects time, does not total study capacity against deadlines", "50% off Starter for 12 months, then full price"),
    faq: [
      ["Is Reclaim good for students with a job?", "Reclaim defends focus time well, but its model is meetings in a work calendar. It does not treat classes and changing shifts as the fixed frame, and its free Lite plan only plans one week ahead."],
      ["How much does Reclaim cost compared with Aevia Plan?", "Reclaim Starter is $10/seat/month billed yearly (students get 50% off for 12 months, then full price). Aevia Plan Student is €24/semester after 1 free month, never auto-charged; Plus is €9/month or €84/year."],
      ["What is the best Reclaim alternative for working students?", "A rota-first planner: Aevia Plan places study around shifts and lectures, totals your real capacity, and replans when the rota changes."],
    ],
  },
  "fantastical-alternative": {
    name: "Fantastical", best: "a beautiful Apple-ecosystem calendar client",
    strength: "Fantastical is a polished calendar with natural-language event entry and excellent Apple-platform apps.",
    gap: "It shows and enters events beautifully; it does not decide where assignment work fits inside your real capacity, and there is no Android or web version.",
    choose: "Choose Fantastical as a calendar client. Choose Aevia Plan as the planning layer that finds the when — on web and Android too.",
    priceFact: "Fantastical Premium costs €69.99/year in the EU; a free tier exists, and there is no Android or web app.",
    rows: rows("Free tier; Premium €69.99/year (EU)", "Yes — a limited free tier", "Apple-ecosystem calendar users", "No — displays shifts, does not plan around them", "No — no capacity maths", "Education discount on request, amount unpublished"),
    faq: [
      ["Is Fantastical good for students with a job?", "As a calendar client, yes — on Apple devices. But it does not plan: it will not place study sessions around your shifts or tell you a week is over capacity, and there is no Android or web version."],
      ["How much does Fantastical cost compared with Aevia Plan?", "Fantastical Premium is €69.99/year in the EU with a limited free tier. Aevia Plan Student is €24/semester after 1 free month, never auto-charged, and works on the web including Android."],
      ["What is a Fantastical alternative that works on Android and web?", "Aevia Plan is web-based, so it runs on Android, Windows and Apple devices — and it plans study around shifts instead of only displaying your calendar."],
    ],
  },
  "calendly-alternative": {
    name: "Calendly", best: "letting other people book time with you",
    strength: "Calendly is excellent for booking links, availability and meeting scheduling.",
    gap: "It solves inbound booking, not personal planning: shifts, study, deadlines and recovery are a different job, and its free plan allows one event type and one calendar.",
    choose: "Choose Calendly for bookings. Choose Aevia Plan to plan your own week around work and study.",
    priceFact: "Calendly's free plan covers 1 event type and 1 calendar; Standard is $10/seat/month billed yearly.",
    rows: rows("Free (1 event type, 1 calendar); Standard $10/seat/month billed yearly", "Yes — one event type, one calendar connection", "People who let others book meetings with them", "No — books meetings into availability, does not plan study", "No — availability is not capacity", "No student pricing"),
    faq: [
      ["Is Calendly a planner for students?", "No. Calendly lets other people book time with you; it does not plan your study, place work around shifts, or check whether your week fits. Students rarely need booking links — they need a plan."],
      ["How much does Calendly cost compared with Aevia Plan?", "Calendly is free for one event type and one calendar; Standard is $10/seat/month billed yearly. Aevia Plan is free to start and Student is €24/semester after 1 free month, never auto-charged."],
      ["What should a working student use instead of Calendly?", "A personal planner built for your own week: Aevia Plan schedules study around your shifts, classes and deadlines and replans when shifts change."],
    ],
  },
  "mystudylife-alternative": {
    name: "MyStudyLife", best: "students who need a timetable and homework tracker",
    strength: "MyStudyLife is purpose-built for school life: class timetables, homework and exam tracking, used by millions of students, with a generous free plan.",
    gap: "It does not place study around work shifts or check capacity: shifts are not first-class blocks, and when a rota changes there is no replan — you rebuild the week by hand.",
    choose: "Stay with MyStudyLife if your week is classes and homework only. Choose Aevia Plan when a job's shifts decide when you can study.",
    priceFact: "MyStudyLife is free; its Plus plan is $39.99/year.",
    rows: rows("Free; Plus $39.99/year", "Yes — generous free plan", "School and university students tracking classes and homework", "No — timetables hold classes, not rotas", "No — tracks tasks, does not total capacity", "Student-native, but priced per year with no work-shift planning"),
    faq: [
      ["Is MyStudyLife good for students who also work?", "MyStudyLife handles classes, homework and exams well, but a job does not fit its model: shifts are not fixed blocks it plans around, and it never checks whether study fits your real free hours."],
      ["How much does MyStudyLife cost compared with Aevia Plan?", "MyStudyLife is free, with Plus at $39.99/year. Aevia Plan is also free to start; Student is €24/semester after 1 free month, never auto-charged, and adds shift-aware planning and capacity checks."],
      ["What is the best MyStudyLife alternative for working students?", "Aevia Plan: it keeps the timetable idea but starts from your shifts and lectures, places study in the gaps, and replans when the rota changes."],
    ],
  },
  "sunsama-alternative": {
    name: "Sunsama", best: "a calm, manual daily planning ritual for professionals",
    strength: "Sunsama's guided daily ritual — pick tasks, estimate, timebox, shut down — is genuinely well designed for professionals with stable days.",
    gap: "The ritual is manual and assumes a day you control: it does not auto-plan around changing rotas, has no student pricing, and has no free plan at all.",
    choose: "Choose Sunsama if you love a manual morning ritual and have a professional salary. Choose Aevia Plan for automatic planning around shifts, on a student budget.",
    priceFact: "Sunsama costs $17/month billed yearly ($204/year) or $22/month billed monthly, and has no free plan — only a 14-day trial.",
    rows: rows("$17/month billed yearly ($204/year) or $22/month; no free plan", "No — 14-day trial, no card required", "Professionals who plan each day by hand", "No — you timebox manually each morning", "Partially — daily workload prompts, no week-level capacity verdict", "No student pricing"),
    faq: [
      ["Is Sunsama good for students with a job?", "Sunsama's ritual assumes a stable day you shape each morning. Shift work breaks that: your free hours change weekly, and Sunsama will not place study around a rota or warn you the week does not fit. It also has no free plan."],
      ["How much does Sunsama cost compared with Aevia Plan?", "Sunsama is $204/year billed yearly ($22/month monthly) with no free plan. Aevia Plan is free to start, Student is €24/semester after 1 free month, and Plus is €84/year."],
      ["What is a free Sunsama alternative for students?", "Aevia Plan: a real free plan, automatic placement of study around shifts and classes, and a capacity verdict instead of a manual ritual."],
    ],
  },
  "akiflow-alternative": {
    name: "Akiflow", best: "professionals who live in keyboard shortcuts and a universal inbox",
    strength: "Akiflow is fast: a universal inbox pulling tasks from work tools, strong keyboard workflows, and timeblocking for professionals.",
    gap: "Its task sources are work tools, not rotas and lecture timetables; it has no free plan, no student pricing, and no capacity check against deadlines.",
    choose: "Choose Akiflow if your chaos is scattered work tasks. Choose Aevia Plan if your chaos is shifts, classes and deadlines on a student budget.",
    priceFact: "Akiflow costs $19/month billed yearly ($228/year) and has no free plan.",
    rows: rows("$19/month billed yearly ($228/year); no free plan", "No", "Professionals consolidating tasks from work tools", "No — timeblocks tasks, but rotas are not its model", "No — no study-capacity verdict", "No student pricing"),
    faq: [
      ["Is Akiflow good for students with a job?", "Akiflow is excellent at gathering tasks from work tools, but lectures and rotas are not its model, it has no free plan, and at $228/year it is priced for professionals, not students."],
      ["How much does Akiflow cost compared with Aevia Plan?", "Akiflow is $19/month billed yearly ($228/year) with no free plan. Aevia Plan is free to start; Student is €24/semester after 1 free month, never auto-charged."],
      ["What is a free Akiflow alternative for working students?", "Aevia Plan: free to start, built around shifts, classes and deadlines, with a capacity check Akiflow does not offer."],
    ],
  },
};
export function generateStaticParams() { return Object.keys(DATA).map((slug) => ({ slug })); }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> { const { slug } = await params; const d = DATA[slug]; if (!d) return {}; return { title: `${d.name} Alternative for Working Students`, description: `Honest ${d.name} alternative for working students: where ${d.name} is strong, where Aevia Plan fits better on shifts, capacity and student pricing. Prices checked ${CHECKED}.`, alternates: { canonical: `/compare/${slug}` }, openGraph: { title: `${d.name} Alternative for Working Students — Aevia Plan`, description: `Where ${d.name} is strong, where Aevia Plan fits better on shifts, capacity and student pricing.`, url: `https://aeviaplan.com/compare/${slug}`, siteName: "Aevia Plan", type: "website", images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }] }, twitter: { card: "summary_large_image", title: `${d.name} Alternative for Working Students`, description: `Honest ${d.name} alternative for working students.`, images: ["/opengraph-image"] } }; }
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params; const d = DATA[slug]; if (!d) notFound();
  const faqLd = { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: d.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })) };
  return <MarketingShell><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqLd) }} /><section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8"><p className="text-[14px] font-medium text-gold">Compare</p>
    <h1 className="mt-5 max-w-3xl text-[42px] font-medium leading-[1.05] text-fg sm:text-[56px]">Aevia Plan vs {d.name} for working students</h1>
    <p className="mt-6 max-w-2xl text-[17px] leading-8 text-fg-muted">{d.strength} {d.gap}</p>
    <div className="card-raised mt-10 p-6"><h2 className="text-[20px] font-medium text-fg">At a glance</h2><p className="mt-3 max-w-2xl text-[14px] leading-6 text-fg-muted">{d.priceFact} Aevia Plan: {AEVIA_PRICE}. Prices checked {CHECKED} on each vendor&apos;s own pricing page.</p></div>
    <div className="mt-10 grid gap-5 lg:grid-cols-2"><article className="card-raised p-6"><h2 className="text-[20px] font-medium text-fg">Where {d.name} wins</h2><p className="mt-3 text-[14px] leading-6 text-fg-muted">Best for {d.best}. {d.strength}</p></article>
      <article className="card-raised p-6"><h2 className="text-[20px] font-medium text-fg">Where Aevia Plan fits</h2><p className="mt-3 text-[14px] leading-6 text-fg-muted">Capacity-aware planning around work shifts, classes and deadlines. Free plan, students first month free then €24 per semester never auto-charged, Plus €9/month or €84/year.</p></article></div>
    <h2 className="mt-14 text-[28px] font-medium text-fg">{d.name} vs Aevia Plan: price and features</h2>
    <div className="mt-6 overflow-x-auto"><table className="w-full border-collapse text-left text-[14px] leading-6"><thead><tr className="border-b border-[var(--border)]"><th className="py-3 pr-4 font-medium text-fg">Attribute</th><th className="py-3 pr-4 font-medium text-fg">{d.name}</th><th className="py-3 font-medium text-fg">Aevia Plan</th></tr></thead><tbody>{d.rows.map((r) => <tr key={r[0]} className="border-b border-[var(--border)]"><th className="py-3 pr-4 font-medium text-fg">{r[0]}</th><td className="py-3 pr-4 text-fg-muted">{r[1]}</td><td className="py-3 text-fg-muted">{r[2]}</td></tr>)}</tbody></table></div>
    <p className="mt-4 text-[13px] text-fg-subtle">Prices checked {CHECKED} on each vendor&apos;s own pricing page; prices change, so check before buying.</p>
    <p className="mt-8 max-w-2xl text-[16px] leading-7 text-fg">{d.choose}</p><Cta />
    <section className="mt-14 border-t border-[var(--border)] pt-10"><h2 className="text-[28px] font-medium text-fg">Common questions</h2>
      {d.faq.map(([q, a]) => <div key={q} className="border-b border-[var(--border)] py-5"><h3 className="text-[16px] font-medium text-fg">{q}</h3><p className="mt-2 max-w-2xl text-[14px] leading-6 text-fg-muted">{a}</p></div>)}
    </section>
    <p className="mt-6 text-[13px] text-fg-subtle">Written by Aevia Plan, updated December 2026. Competitor features and prices change; check {d.name} directly before buying. No fake ratings or paid placement.</p>
    <nav aria-label="More comparisons" className="mt-8 flex flex-wrap gap-4 text-[14px]">{Object.entries(DATA).filter(([k]) => k !== slug).map(([k, v]) => <Link key={k} className="text-gold underline" href={`/compare/${k}`}>{v.name} alternative</Link>)}<Link className="text-gold underline" href="/compare">All comparisons</Link><Link className="text-gold underline" href="/pricing">Pricing</Link></nav>
  </section></MarketingShell>;
}
