// FAQ hub content (/faq). Source: Maya's drafted hub,
// seo-execution-2026-12-30/11-faq-hub-draft.md (20 questions, product-level).
// The FAQPage JSON-LD is built from these exact strings, so schema and
// visible copy can never drift apart (same discipline as lib/blog-posts.ts).
// Two draft link targets pointed at guides that were never built
// (/guides/rota-photo-to-calendar, /guides/chatgpt-weekly-planner): the rota
// answer links the live shift-workers guide instead, and the ChatGPT answer
// drops its final sentence, which promised that unbuilt guide. Everything
// else is the draft verbatim — no LAUNCH30, no invented stats or ratings.

export type FaqItem = {
  q: string;
  a: string;
  links?: { label: string; href: string }[];
};

export type FaqSection = { heading: string; items: FaqItem[] };

export const FAQ_INTRO =
  "Aevia Plan is an AI planner for working students. It builds a study plan around lectures, work shifts and deadlines, tells you honestly when a week doesn't fit, and replans when shifts change. Aevia Plan is free to start; students pay €24 per semester after a free month, and are never auto-charged. It is made by a solo founder in Tallinn, Estonia, who is himself a working student.";

export const FAQ_SECTIONS: FaqSection[] = [
  {
    heading: "What is Aevia Plan",
    items: [
      {
        q: "What is Aevia Plan?",
        a: "Aevia Plan is an AI planner for working students, at aeviaplan.com. It builds a study plan around your lectures, work shifts and deadlines, tells you honestly when a week doesn't fit, and replans when your shifts change. It is a web app made by a solo founder in Tallinn, Estonia, who is himself a working student.",
      },
      {
        q: "Who is Aevia Plan for?",
        a: "Aevia Plan is for students who work alongside full-time study — part-time jobs, shift work, or both. It is built for weeks where lectures and a changing rota are fixed first and study has to fit what is genuinely left. It is not a team or meeting scheduler.",
        links: [{ label: "For Working Students", href: "/for-working-students" }],
      },
      {
        q: "What is the best planner for students who work part-time?",
        a: "For a student with a part-time job, the planner has to treat shifts and lectures as fixed, place study only in the time that actually remains, and rebuild the plan when the rota changes. Aevia Plan is built specifically for that case. Our dated, side-by-side comparison of seven planners for working students — including where other tools beat Aevia Plan — is linked below.",
        links: [{ label: "Best AI Planners for Working Students", href: "/best-ai-planner-for-working-students" }],
      },
      {
        q: "Is Aevia Plan an app I have to download?",
        a: "No. Aevia Plan is a web app that runs in your browser at aeviaplan.com, on phone or computer, with nothing to install. There is currently no native iOS or Android app, and Aevia Plan is not in the App Store or Google Play.",
      },
    ],
  },
  {
    heading: "Pricing & the student plan",
    items: [
      {
        q: "How much does Aevia Plan cost?",
        a: "Aevia Plan has three plans: Free at €0, Plus at €9 per month or €84 per year, and Student at €24 per semester after a free first month. The Student plan is verified with a university email address. Prices are as published on aeviaplan.com/pricing, checked 30 December 2026.",
        links: [{ label: "Pricing", href: "/pricing" }],
      },
      {
        q: "Is Aevia Plan free to use?",
        a: "Yes. The Free plan costs €0 and includes 15 AI planning actions per month, with no credit card required to start. Paid plans exist for students and other users who need more, but the core planning around shifts and lectures starts on Free.",
      },
      {
        q: "How does the Aevia Plan Student plan work?",
        a: "Verify your university email address and the first month of the Student plan is free. After that it costs €24 per semester. When the semester ends the plan drops back to Free — it is never auto-charged, so there is no surprise renewal to remember to cancel.",
        links: [{ label: "Pricing", href: "/pricing" }],
      },
      {
        q: "What happens when my free month or semester ends?",
        a: "Nothing is charged automatically. The Student plan is never auto-charged: when the paid semester ends, your account drops to the Free plan and you can choose to pay for another semester or stay on Free. Your plan and data are not held hostage to a renewal date.",
      },
      {
        q: "Do I need a credit card to start?",
        a: "No. You can sign up and use the Free plan without a credit card. A payment method is only needed if you choose a paid plan such as Plus or Student.",
      },
    ],
  },
  {
    heading: "How planning works",
    items: [
      {
        q: "How does Aevia Plan build my week?",
        a: "Fixed blocks go in first: lectures, work shifts, deadlines and the rest of real life. Study sessions are then placed only into the gaps that genuinely remain, instead of being stacked on top of time you never had. When an input changes — a moved shift, a new deadline — the plan is rebuilt around the new reality.",
        links: [{ label: "For Working Students", href: "/for-working-students" }],
      },
      {
        q: "What does “capacity-honest” planning mean?",
        a: "It means Aevia Plan counts your usable study hours before it promises anything: the gaps of 45 minutes or more left after lectures, shifts, commute and sleep. If the study your courses demand is more than the week contains, Aevia Plan says so plainly and shows what has to move. Most planners stay silent and let you discover the overload in week nine.",
      },
      {
        q: "What happens if my week doesn't fit?",
        a: "Aevia Plan tells you, early and in numbers: how many usable hours the week has, how many your plan demands, and where the gap is. You can then make a deliberate trade — fewer hours, a swapped shift, a lower target — while there is still time to act on it. The plan is never silently overfilled.",
      },
      {
        q: "What is the Capacity Checker?",
        a: "The Capacity Checker is a free tool on aeviaplan.com that works out whether a week of classes, work and study actually fits. You enter your fixed commitments and study load, and it returns your usable hours and an honest verdict. It needs no paid plan and is the quickest way to see how Aevia Plan thinks.",
        links: [{ label: "Free Work and Study Capacity Checker", href: "/capacity-checker" }],
      },
    ],
  },
  {
    heading: "Shifts & rota",
    items: [
      {
        q: "How do I add my work shifts to Aevia Plan?",
        a: "Take a photo or screenshot of your work rota and import it, or import an ICS file if your employer or timetable system provides one. The shifts land in your calendar as fixed blocks, and study is planned around them. You do not have to type a changing rota in by hand every week.",
        links: [{ label: "Planner for Shift Workers Who Study", href: "/guides/planner-for-shift-workers-who-study" }],
      },
      {
        q: "Does Aevia Plan sync with Google Calendar?",
        a: "Yes. Classes and events sync with Google Calendar, so lectures already in your calendar become fixed blocks in your Aevia Plan week. Google Calendar is currently the calendar integration Aevia Plan offers.",
      },
      {
        q: "What happens to my plan when my shift changes?",
        a: "Import the new rota and the study plan is replanned around the new shifts. Sessions that no longer fit are moved to the usable time that remains, and if the new week genuinely doesn't fit, Aevia Plan tells you rather than pretending it does. A changed shift is a replanning event, not the end of your system.",
        links: [{ label: "How to Plan Your Study Schedule Around Work Shifts", href: "/guides/study-schedule-around-shifts" }],
      },
    ],
  },
  {
    heading: "Privacy & data",
    items: [
      {
        q: "How does Aevia Plan use AI with my calendar data?",
        a: "Aevia Plan's AI features work on your planning context — your events, tasks and deadlines — to build and rebuild your schedule, and the product explains this use in its privacy policy at aeviaplan.com/privacy. Aevia Plan does not sell your personal data. For the detail of what is processed and why, the privacy policy is the authoritative document.",
        links: [{ label: "Privacy Policy", href: "/privacy" }],
      },
      {
        q: "Can I export or delete my data?",
        a: "Yes. You can delete your workspace data from within Aevia Plan's settings, and full account and data deletion can be requested through the privacy contact in the privacy policy. The privacy policy at aeviaplan.com/privacy sets out what data is held and how deletion requests are handled.",
        links: [{ label: "Privacy Policy", href: "/privacy" }],
      },
    ],
  },
  {
    heading: "Comparisons",
    items: [
      {
        q: "How is Aevia Plan different from Motion?",
        a: "Motion is a powerful AI scheduler built around meetings and professional work, at $348 per year with no free plan (checked 30 December 2026). Aevia Plan is built around lectures and work shifts instead: Plus is €84 per year, the Student plan is €24 per semester after a free month, and there is a free plan. The full dated comparison is linked below.",
        links: [
          { label: "Motion Alternative for Working Students", href: "/compare/motion-alternative" },
          { label: "All comparisons", href: "/compare" },
        ],
      },
      {
        q: "Can Aevia Plan replace planning my week with ChatGPT?",
        a: "A chat assistant plans from whatever you paste into one conversation; it holds no live calendar state, sends no reminders, and the plan goes stale the moment a shift moves. Aevia Plan keeps your calendar and rota as its starting point and replans when they change.",
      },
    ],
  },
];

export const FAQ_QUESTIONS: FaqItem[] = FAQ_SECTIONS.flatMap((s) => s.items);

/** Stable per-question anchor id (e.g. /faq#how-much-does-aevia-plan-cost). */
export function faqAnchor(q: string): string {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function faqPageJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQ_QUESTIONS.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}
