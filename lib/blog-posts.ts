// Blog content (Maya drafts, seo-execution-2026-12-30/blog/). Data-driven:
// a new post is one entry here — index, sitemap, routes and llms.txt pick it
// up from this list. Body text supports light inline markup only:
// **bold** and [label](/internal-path). FAQ answers are plain text and are
// rendered verbatim — the FAQPage JSON-LD is built from the same strings,
// so schema and visible FAQ can never drift apart.

export type BlogBlock =
  | { type: "p"; text: string }
  | { type: "h3"; text: string }
  | { type: "list"; items: string[] }
  | { type: "pull"; quote: string; cite?: string }
  | { type: "facts"; facts: { value: string; label: string }[]; note: string };

export type BlogSection = { h: string; blocks: BlogBlock[] };

export type BlogPost = {
  slug: string;
  title: string;
  description: string;
  category: "Study around work" | "Replanning" | "Capacity";
  date: string;
  dateISO: string;
  /** ISO date of the last material edit; Article schema dateModified falls
   *  back to dateISO when unset. Set this whenever a post is edited after
   *  publication — dates stay honest, never backdated. */
  modifiedISO?: string;
  readMinutes: number;
  lede: string;
  glance: string[];
  weekBox?: { title: string; rows: [string, string][] };
  sections: BlogSection[];
  faq: [string, string][];
  links: [string, string][];
  nextSlug: string;
  cta: { heading: string; text: string; secondaryLabel: string; secondaryHref: string };
};

export const BLOG_CATEGORIES = ["Study around work", "Replanning", "Capacity"] as const;

export const BLOG_POSTS: BlogPost[] = [
  {
    slug: "plan-study-around-part-time-job",
    title: "How to Plan Study Around a Part-Time Job (With a Real Worked Week)",
    description:
      "A step method for fitting study around lectures and shifts, with a fully worked example week — including the shortfall, and what to do about it.",
    category: "Study around work",
    date: "30 December 2026",
    dateISO: "2026-12-30",
    readMinutes: 7,
    lede: "Most study-planning advice assumes you choose your hours. If you work, you don't. Your lectures are fixed, your shifts are fixed by someone else, and study is supposed to happen in whatever is left. This post shows a method that starts from that reality — and a real worked week, including the part where the numbers don't quite fit.",
    glance: [
      "Plan in this order: fixed blocks first (lectures, shifts, sleep), then count the gaps that are actually usable, then place study. Never place study into an empty-looking calendar first.",
      "A gap counts as usable study time if it's 45 minutes or longer and you're not wrecked — the hour after a closing shift is not study time, whatever the calendar says.",
      "Compare demand (what your courses actually need this week) with supply (usable gaps). If demand is bigger, use a lever — don't just plan to \"be more focused.\"",
      "In the worked week below: 13 hours of study demand, 12 usable hours. The 1-hour gap is closed by cutting a task down, not by optimism.",
    ],
    weekBox: {
      title: "The worked week",
      rows: [
        ["Study demand", "13 hours"],
        ["Usable gaps (45+ min)", "12 hours"],
        ["Shortfall", "1 hour"],
        ["Closed by", "Shrinking one task"],
      ],
    },
    sections: [
      {
        h: "The method: fixed blocks first",
        blocks: [
          {
            type: "list",
            items: [
              "**Step 1 — Place what you don't control.** Lectures, seminars, shifts, and the commute around them. These are not negotiable inside the week, so they go in first and everything else works around them.",
              "**Step 2 — Protect sleep and one recovery block.** Sleep is a fixed block, not a reward for finishing. If your plan only works by cutting sleep, it doesn't work — it borrows from Thursday to pay Monday.",
              "**Step 3 — Count usable gaps, honestly.** Go through what's left and mark only the gaps of 45 minutes or more where you could realistically open a book. Twenty minutes between lectures is phone time. The evening after a shift that ends at 22:00 is recovery, not a study session. This number — your real supply — is almost always smaller than you hoped. That's information, not failure.",
              "**Step 4 — Write down demand.** For each course: what's actually due or needed this week, and a rough hour estimate. An essay is not \"essay\" — it's \"draft the middle section, ~2 hours.\" Vague demand always underestimates.",
              "**Step 5 — Place deadlines backwards, then fill.** Put the last work session for each deadline at least half a day before it's due. Then place the earlier sessions. Fill remaining gaps with review and reading.",
              "**Step 6 — Compare, and use a lever if it doesn't fit.** If demand beats supply, you have four honest levers: swap or drop a shift, reduce paid hours that week, lower the target (a good essay, not a perfect one), or drop load (defer the optional reading). \"Try harder\" is not a lever.",
            ],
          },
          {
            type: "pull",
            quote:
              "Planning against the dozens is how students end up doing an essay at 02:00 and concluding they have a discipline problem. They have an arithmetic problem.",
            cite: "From the worked week below",
          },
        ],
      },
      {
        h: "The worked week",
        blocks: [
          {
            type: "p",
            text: "Mari is a second-year student with a café job. This is an example week, with example numbers — the point is the arithmetic, which you can rerun with your own.",
          },
          { type: "h3", text: "Fixed blocks" },
          {
            type: "list",
            items: [
              "Lectures: Mon 10:00–14:00, Wed 10:00–14:00, Thu 12:00–14:00, Fri 10:00–12:00 → **12 hours**",
              "Shifts: Tue 16:00–21:00, Thu 17:00–22:00, Sat 09:00–15:00 → **16 hours**",
              "Sleep: 8 hours a night → **56 hours**",
              "Commute: roughly 45 minutes each way on campus and shift days → **~6 hours**",
            ],
          },
          { type: "h3", text: "Due this week" },
          {
            type: "list",
            items: [
              "Essay, Friday 23:59 — estimated **7 hours**",
              "Problem set, Wednesday 18:00 — **2 hours**",
              "Seminar reading for Monday — **1.5 hours**",
              "Lecture review and notes — **2.5 hours**",
              "**Total demand: 13 hours**",
            ],
          },
          { type: "h3", text: "Usable gaps (45+ minutes, not post-shift)" },
          {
            type: "list",
            items: [
              "Sunday 17:00–18:30 (1.5h) · Monday after lectures 16:00–18:00 and 19:00–20:30 (3.5h) · Tuesday morning before the shift 09:00–11:00 (2h) · Wednesday after lectures 15:00–17:00 (2h) · Thursday between lecture and shift, in the library 14:45–16:15 (1.5h) · Friday after lectures 13:00–14:30 (1.5h)",
              "**Total supply: 12 hours**",
            ],
          },
          { type: "h3", text: "The placement" },
          {
            type: "list",
            items: [
              "Essay (7h): Sun 1.5h start → Mon 2h → Tue 2h → Fri 1.5h final pass, done by Friday afternoon, not Friday night",
              "Problem set (2h): Wed 15:00–17:00, submitted before the 18:00 deadline with an hour to spare",
              "Reading (1.5h): Mon 19:00–20:30",
              "Review (1.5h of 2.5h): Thu library gap",
            ],
          },
          {
            type: "p",
            text: "**The honest part: it doesn't quite fit.** Demand was 13 hours, supply was 12. The gap landed on lecture review, and the fix was a lever, not willpower: review shrank from \"rewrite notes properly\" (2.5h) to \"notes and flashcards only\" (1.5h). The week now fits — with zero buffer. That matters: a week with no buffer is a week that one rota change breaks. When that happens, you need a replan routine, not a new personality. (We wrote that routine up here: [Your rota changed. Now what?](/blog/rota-changed-replan-routine))",
          },
          {
            type: "facts",
            facts: [
              { value: "13h", label: "Study demand — essay 7h, problem set 2h, reading 1.5h, review 2.5h" },
              { value: "12h", label: "Usable supply — gaps of 45+ minutes, not post-shift, after sleep and commute" },
              { value: "1h", label: "Shortfall — closed by shrinking review from 2.5h to 1.5h, not by optimism" },
            ],
            note: "Example arithmetic from this post's worked week — rerun it with your own lectures, shifts and deadlines. A week with zero buffer is a week one rota change breaks, which is why the replan routine matters.",
          },
          {
            type: "p",
            text: "Notice what the calendar alone would have told Mari: \"you have dozens of free hours.\" She doesn't. She has 12 usable ones.",
          },
        ],
      },
      {
        h: "Where Aevia Plan fits",
        blocks: [
          {
            type: "p",
            text: "Everything above can be done on paper, and for a stable week, paper is fine. Aevia Plan is the planner we built for the weeks that aren't stable: it holds your lectures and shifts as the fixed blocks, counts your usable gaps the way Step 3 does, tells you when demand beats supply instead of letting you discover it on Thursday, and replans when a shift moves. Getting the rota in is the annoying part — here's how [turning a photo of your work rota into a calendar](/guides/planner-for-shift-workers-who-study) works. Aevia Plan is free to start (15 AI planning actions a month); the Student plan is 1 month free, then €24 per semester, and never auto-charges. If you want to run your own week's numbers before planning anything, the free [capacity checker](/capacity-checker) does Step 3 and the demand–supply comparison in about a minute.",
          },
          {
            type: "p",
            text: "This method sits inside the bigger picture on our [guide for working students](/for-working-students) — this post is the weekly practice of it.",
          },
        ],
      },
    ],
    faq: [
      [
        "How many hours should a student with a part-time job study each week?",
        "As many as your usable gaps honestly hold — for a typical 12–16 hours of lectures plus a 16-hour job, that's often 10–14 hours, not the 25+ that generic advice implies. Count your gaps of 45 minutes or more after lectures, shifts, commute and sleep; that number, not a rule of thumb, is your budget.",
      ],
      [
        "What order should I plan my week in?",
        "Fixed blocks first — lectures, shifts, sleep, commute. Then count usable gaps, write down what each course actually demands this week, place deadline work backwards from its due time, and only then fill what's left with review and reading.",
      ],
      [
        "What if my study demand is more than my free time?",
        "Then the week doesn't fit, and no planner fixes that. Use a lever: swap or drop a shift, cut paid hours for that week, lower the target on one task, or defer optional load. Shrinking one task deliberately beats failing at all of them accidentally.",
      ],
      [
        "Should I study right after a work shift?",
        "Usually no. The hour after a shift — especially a late one — is low-quality for anything demanding. Count it as recovery. If it's all you have on a given day, use it for light tasks only: flashcards, organising notes, reading, never new problem-solving.",
      ],
    ],
    links: [
      ["Aevia Plan for working students", "/for-working-students"],
      ["Run your own numbers in the free capacity checker", "/capacity-checker"],
      ["Planner for shift workers who study", "/guides/planner-for-shift-workers-who-study"],
      ["See plans and pricing", "/pricing"],
    ],
    nextSlug: "rota-changed-replan-routine",
    cta: {
      heading: "Run your own week's numbers.",
      text: "First month free for students, then €24 per semester, never auto-charged. Plus is €9/mo or €84/yr. Or start with the free capacity checker — it does the demand–supply comparison in about a minute.",
      secondaryLabel: "Try the capacity checker",
      secondaryHref: "/capacity-checker",
    },
  },
  {
    slug: "rota-changed-replan-routine",
    title: "Your Rota Changed. Now What? A 10-Minute Replan Routine",
    description:
      "Your manager moved a shift and your study plan is now fiction. A 10-minute triage routine — what to protect, what to move, what to drop — with a worked example.",
    category: "Replanning",
    date: "30 December 2026",
    dateISO: "2026-12-30",
    readMinutes: 6,
    lede: "It usually arrives as a message in the group chat: \"Can you take Thursday evening instead?\" One shift moves, and the study plan you built on Sunday quietly becomes fiction. The plan isn't the problem. Every working student's plan breaks — the difference is whether you have a routine for the next ten minutes, or a guilty evening of half-replanning while the old plan sits there accusing you.",
    glance: [
      "A rota change doesn't break your whole week. It breaks specific blocks. Find exactly those, and only those.",
      "Triage every affected task: **protect** (deadline inside 48 hours, sleep, the shift itself), **move** (flexible study with a real gap to land in), **drop or shrink** (perfection passes, optional load).",
      "Never pay for a moved shift with sleep. Sleep is the one block that makes the rest of the week possible.",
      "Ten minutes, in order: see what moved → find the collisions → triage → re-place → sanity-check the new total.",
    ],
    sections: [
      {
        h: "Why the old plan can't just \"shift along\"",
        blocks: [
          {
            type: "p",
            text: "A study plan built on Sunday assumed specific gaps: the library hour between Thursday's lecture and shift, the free Saturday morning. A rota change doesn't move those gaps — it deletes some and creates others, usually worse ones (a gap before an early shift is not the same as a gap after a lecture). Dragging the same sessions into new holes without re-checking them is how you end up booked to write an essay in the 40 minutes after a closing shift. The sessions may survive; the assumptions underneath them don't. So the routine starts from the change, not from the plan.",
          },
          {
            type: "pull",
            quote:
              "Every working student's plan breaks — the difference is whether you have a routine for the next ten minutes, or a guilty evening of half-replanning.",
            cite: "The routine, in one line",
          },
        ],
      },
      {
        h: "The 10-minute routine",
        blocks: [
          {
            type: "list",
            items: [
              "**Minutes 0–2: See exactly what moved.** Write down the old shift and the new shift. Not \"Thursday changed\" — \"Thursday 17:00–22:00 became Thursday 14:00–19:00.\" Vague changes produce vague panic; specific ones produce a short list.",
              "**Minutes 2–4: Find the collisions.** Look at your planned sessions and mark only the ones the change actually touches: sessions inside the new shift, sessions in gaps that no longer exist, and sessions whose quality changed (a deep-work block that is now post-shift is a collision too). Everything else in the week is untouched. Leave it alone.",
            ],
          },
          { type: "h3", text: "Minutes 4–7: Triage each affected task" },
          {
            type: "list",
            items: [
              "**Protect** — anything due within 48 hours, anything that is a prerequisite for tomorrow (the reading the seminar assumes), and sleep. These get re-placed first, into your best remaining gaps, full size.",
              "**Move** — flexible study: review, flashcards, next week's prep. It goes into whatever genuine gaps (45+ minutes, not post-shift) the new rota created or left behind. If it lands smaller, that's fine — moved work can shrink a little.",
              "**Drop or shrink** — the perfection pass on an already-decent draft, the optional chapter, the \"just in case\" summary. This is the pressure valve. Dropping deliberately, on paper, in minute six, is a completely different thing from running out of week on Friday and dropping by accident.",
            ],
          },
          {
            type: "list",
            items: [
              "**Minutes 7–9: Re-place, in triage order.** Protected first, moved second. Dropped tasks come off the plan visibly — delete them, don't leave them haunting the week.",
              "**Minutes 9–10: Sanity-check the total.** Add up the week's study demand and usable supply again, the way the [worked-week method](/blog/plan-study-around-part-time-job) does it. If the new week doesn't fit even after triage, the problem is no longer scheduling — it's load, and the answer is a conversation (swap the shift back, ask for fewer hours this week, email a lecturer before the deadline, not after).",
            ],
          },
        ],
      },
      {
        h: "A worked example",
        blocks: [
          {
            type: "p",
            text: "Take the week from our worked example: essay due Friday, problem set Wednesday, shifts Tuesday/Thursday/Saturday. On Wednesday morning the message lands: Thursday's shift moves from 17:00–22:00 to 14:00–19:00, and Saturday gains an extra evening shift, 17:00–21:00.",
          },
          {
            type: "list",
            items: [
              "**What moved:** Thursday 14:00–19:00 now work. Saturday evening now work.",
              "**Collisions:** the Thursday library block (14:45–16:15 lecture review) is inside the new shift — gone. Nothing was planned Saturday evening, so that change costs recovery time, not study time. One real collision, not a ruined week.",
              "**Triage:** the review is *move* class — flexible, no deadline. The essay's Friday final pass is *protect* class (deadline day) and is untouched by the change, so it stays exactly where it was.",
              "**Re-place:** the new rota leaves Thursday 19:45 onwards — post-shift, so not for review. Friday has a gap before lectures, 08:30–09:45, on campus early. Review moves there, shrunk from 1.5 hours to 1 hour: notes only, no flashcards.",
              "**Sanity check:** the week loses 30 minutes of its least important task and one Saturday evening of rest. It still fits. Total damage from a rota change that felt catastrophic at 09:00: half an hour of flashcards.",
            ],
          },
          {
            type: "facts",
            facts: [
              { value: "10 min", label: "The whole routine, start to finish — see what moved, find the collisions, triage, re-place, sanity-check" },
              { value: "1", label: "Real collision in the worked example — one library block inside the new shift, not a ruined week" },
              { value: "30 min", label: "Total damage in the example: review shrunk from 1.5 hours to 1 hour, the flashcards dropped" },
            ],
            note: "Numbers from the worked example in this post. Most rota changes damage one or two blocks; the routine's job is proving that in ten minutes, before you abandon a week that was 90% fine.",
          },
          {
            type: "p",
            text: "That's the normal case. Most rota changes damage one or two blocks, and the routine's real job is proving that to you in ten minutes — before you either abandon the plan entirely or spend the evening rebuilding a week that was 90% fine.",
          },
        ],
      },
      {
        h: "Doing this by hand vs. in Aevia Plan",
        blocks: [
          {
            type: "p",
            text: "The routine above is deliberately tool-free: paper and ten honest minutes. Where it gets tedious is repetition — if your rota changes most weeks, you are running this triage most weeks, and the \"find the collisions\" step means holding your whole plan in your head each time. This is the specific job Aevia Plan was built to do: your lectures and shifts are the fixed blocks, your study sits in the usable gaps, and when a shift moves, Aevia replans the affected sessions and shows you the new total — protect, move and drop decisions included — instead of leaving you to rediscover them. It's also, frankly, the test that separates planners from chatbots: a plan pasted into a chat window is stale text the moment the rota moves. If you're choosing tools, the full honest comparison is in our list of the [best AI planners for working students](/best-ai-planner-for-working-students) — including the ones that beat us for people whose weeks never change.",
          },
        ],
      },
    ],
    faq: [
      [
        "My shift changed and my study plan is ruined. Where do I start?",
        "Start from the change, not the plan. Write down exactly what moved, find only the study sessions it collides with, and triage those: protect deadlines inside 48 hours, move flexible study into real gaps, drop or shrink the perfection work. Most changes damage one or two blocks, not the week.",
      ],
      [
        "What should I never move when replanning?",
        "Sleep, and work due within 48 hours. Paying for a moved shift with sleep just moves the damage to every following day. If the week can't fit without cutting sleep, the problem is total load — hours or deadlines — not scheduling.",
      ],
      [
        "What do I drop first when a week stops fitting?",
        "The perfection pass: the third re-read of a decent draft, the optional chapter, the just-in-case summary. Drop it deliberately and delete it from the plan. Deliberate dropping in ten minutes beats accidental dropping at the deadline.",
      ],
      [
        "How often should I replan?",
        "Whenever the rota changes, and once briefly at the start of each week. If your rota is stable, the weekly check takes two minutes. If it changes weekly, the 10-minute routine is the habit that keeps the plan — and the week — intact.",
      ],
    ],
    links: [
      ["The worked-week method this routine repairs", "/blog/plan-study-around-part-time-job"],
      ["Best AI planners for working students, compared", "/best-ai-planner-for-working-students"],
      ["See plans and pricing", "/pricing"],
    ],
    nextSlug: "plan-study-around-part-time-job",
    cta: {
      heading: "When the rota moves, the plan moves with it.",
      text: "First month free for students, then €24 per semester, never auto-charged. Plus is €9/mo or €84/yr. Aevia Plan replans the affected sessions when a shift changes — protect, move and drop decisions included.",
      secondaryLabel: "Read the worked-week method",
      secondaryHref: "/blog/plan-study-around-part-time-job",
    },
  },
];

export function getBlogPost(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug);
}
