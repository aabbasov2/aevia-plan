import type { Metadata } from "next";
import Link from "next/link";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { FAQ_INTRO, FAQ_SECTIONS, faqAnchor, faqPageJsonLd } from "@/lib/faq-page";
import { serializeJsonLd } from "@/lib/json-ld";

export const metadata: Metadata = {
  title: { absolute: "Aevia Plan FAQ — AI Planner for Working Students: Pricing, Student Plan, Shifts" },
  description:
    "Answers about Aevia Plan, the AI planner for working students: pricing, the €24/semester Student plan (never auto-charged), planning around shifts, rota import, Google Calendar sync, privacy and how it compares.",
  alternates: { canonical: "/faq" },
  openGraph: {
    title: "Aevia Plan FAQ — AI Planner for Working Students: Pricing, Student Plan, Shifts",
    description:
      "Pricing, the Student plan, planning around shifts, rota import, Google Calendar sync, privacy and comparisons — answered plainly.",
    url: "https://aeviaplan.com/faq",
    siteName: "Aevia Plan",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "Aevia Plan FAQ",
    description: "Pricing, the Student plan, shifts, rota import, sync and privacy — answered plainly.",
    images: ["/opengraph-image"],
  },
};

const INK_LINK = "font-semibold text-gold underline decoration-[#d8b26a] underline-offset-2";

export default function Page() {
  return (
    <MarketingShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqPageJsonLd()) }} />
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8">
        <div className="max-w-[640px]">
          <p className="text-[14px] font-medium text-gold">FAQ</p>
          <h1 className="mt-4 text-[31px] font-medium leading-[1.15] tracking-tight text-fg sm:text-[40px]">Frequently asked questions</h1>
          <p className="mt-4 text-[16.5px] leading-[1.6] text-fg-muted">{FAQ_INTRO}</p>
        </div>

        {FAQ_SECTIONS.map((section) => (
          <section key={section.heading} className="mt-14">
            <h2 className="text-[24px] font-medium leading-[1.3] tracking-tight text-fg">{section.heading}</h2>
            <div className="mt-2 border-t border-[var(--border)]">
              {section.items.map((item) => (
                <div key={item.q} id={faqAnchor(item.q)} className="scroll-mt-24 border-b border-[var(--border)] py-6">
                  <h3 className="max-w-[62ch] text-[17px] font-semibold leading-[1.45] text-fg">{item.q}</h3>
                  <p className="mt-2 max-w-[68ch] text-[15px] leading-[1.7] text-fg-muted">{item.a}</p>
                  {item.links ? (
                    <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[14.5px]">
                      {item.links.map((l) => (
                        <Link key={l.href + l.label} href={l.href} className={INK_LINK}>
                          {l.label}
                        </Link>
                      ))}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ))}

        <section className="mt-16 grid items-center gap-8 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-7 sm:p-10 lg:grid-cols-[1fr_auto]">
          <div>
            <h2 className="max-w-[26ch] text-[26px] font-medium leading-[1.3] tracking-tight text-fg">Still deciding? Run your own week&apos;s numbers.</h2>
            <p className="mt-2.5 max-w-[52ch] text-[15px] leading-[1.6] text-fg-muted">
              First month free for students, then €24 per semester, never auto-charged. Plus is €9/mo or €84/yr. Free starts with 15 AI planning actions a month.
            </p>
          </div>
          <div className="flex flex-col items-stretch gap-3 text-center">
            <Link href="/signup" className="btn btn-gold h-12 px-5 text-[14px]">
              Start free
            </Link>
            <Link href="/capacity-checker" className="btn h-12 px-5 text-[14px]">
              Try the capacity checker
            </Link>
            <span className="text-[12.5px] text-fg-muted">No card needed to start free.</span>
          </div>
        </section>
      </section>
    </MarketingShell>
  );
}
