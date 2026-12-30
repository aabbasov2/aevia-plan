import type { Metadata } from "next";
import Link from "next/link";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { BLOG_CATEGORIES, BLOG_POSTS, type BlogPost } from "@/lib/blog-posts";

export const metadata: Metadata = {
  title: "Blog — Planning Methods for Working Students | Aevia Plan",
  description:
    "Planning methods for students who work — worked weeks, replan routines and the capacity maths, with the numbers shown.",
  alternates: { canonical: "/blog" },
  openGraph: {
    title: "Blog — Planning Methods for Working Students | Aevia Plan",
    description: "Worked weeks, replan routines and capacity maths for students who work — with the numbers shown.",
    url: "https://aeviaplan.com/blog",
    siteName: "Aevia Plan",
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }],
  },
  twitter: { card: "summary_large_image", title: "Aevia Plan Blog", description: "Planning methods for students who work, with the numbers shown.", images: ["/opengraph-image"] },
};

const catAnchor = (c: string) => `cat-${c.toLowerCase().replace(/[^a-z]+/g, "-")}`;

function Featured({ post }: { post: BlogPost }) {
  return (
    <article id={catAnchor(post.category)} className="mt-9 grid gap-10 rounded-[10px] bg-[#ede6d6] p-7 text-[#1c1a15] shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:p-11 lg:grid-cols-[1fr_290px]">
      <div>
        <span className="inline-block rounded-full border border-[#7a5a22] px-3 py-1 text-[12px] font-semibold tracking-wide text-[#7a5a22]">{post.category}</span>
        <h2 className="serif mt-4 max-w-[24ch] text-[26px] font-semibold leading-[1.18] sm:text-[34px]">
          <Link href={`/blog/${post.slug}`}>{post.title}</Link>
        </h2>
        <p className="mt-4 max-w-[56ch] text-[16px] leading-[1.65] text-[#33302a]">{post.lede}</p>
        <Link href={`/blog/${post.slug}`} className="mt-5 inline-block border-b-2 border-[#d8b26a] pb-0.5 text-[15px] font-bold text-[#7a5a22]">
          Read the post
        </Link>
        <div className="mt-5 flex flex-wrap gap-3.5 text-[13px] text-[#5c564a]">
          <span>By the Aevia Plan team</span>
          <span>{post.date}</span>
          <span>{post.readMinutes} min read</span>
        </div>
      </div>
      {post.weekBox ? (
        <div className="self-center rounded-lg border border-[#c9bda0] bg-[#f3eddd] p-5">
          <h3 className="text-[13px] font-bold uppercase tracking-[0.06em] text-[#7a5a22]">{post.weekBox.title}</h3>
          {post.weekBox.rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-3 border-b border-[#c9bda0] py-2.5 text-[14px] text-[#5c564a] last:border-b-0">
              <span>{label}</span>
              <strong className="whitespace-nowrap font-semibold text-[#1c1a15]">{value}</strong>
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

export default function Page() {
  const [featured, ...rest] = BLOG_POSTS;
  return (
    <MarketingShell>
      <section className="mx-auto max-w-6xl px-5 pb-20 pt-10 sm:px-8">
        <div className="max-w-[640px]">
          <h1 className="text-[31px] font-medium leading-[1.15] tracking-tight text-fg sm:text-[40px]">Blog</h1>
          <p className="mt-4 text-[16.5px] leading-[1.6] text-fg-muted">
            Planning methods for students who work — worked weeks, replan routines and the capacity maths, with the numbers shown.
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            <span className="rounded-full bg-gold px-3.5 py-1.5 text-[13px] font-semibold text-[#171307]">All posts</span>
            {BLOG_CATEGORIES.map((c) => (
              <Link key={c} href={`#${catAnchor(c)}`} className="rounded-full border border-[rgba(216,178,106,0.35)] px-3.5 py-1.5 text-[13px] text-fg-muted">
                {c}
              </Link>
            ))}
          </div>
        </div>

        <Featured post={featured} />

        <div className="mt-6 border-t border-[var(--border)]">
          {rest.map((post) => (
            <article key={post.slug} id={catAnchor(post.category)} className="grid items-start gap-2.5 border-b border-[var(--border)] py-7 sm:grid-cols-[1fr_auto] sm:gap-6">
              <div>
                <h2 className="max-w-[44ch] text-[20px] font-semibold leading-[1.35] text-fg">
                  <Link href={`/blog/${post.slug}`}>{post.title}</Link>
                </h2>
                <p className="mt-2 max-w-[62ch] text-[14.5px] leading-[1.6] text-fg-muted">{post.lede}</p>
                <div className="mt-3 flex gap-3.5 text-[13px] text-fg-muted">
                  <span>{post.date}</span>
                  <span>{post.readMinutes} min read</span>
                </div>
              </div>
              <span className="inline-block justify-self-start rounded-full border border-[#7a5a22] px-3 py-1 text-[12px] font-semibold tracking-wide text-gold sm:justify-self-end">{post.category}</span>
            </article>
          ))}
        </div>

        <section className="mt-16 grid items-center gap-8 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-7 sm:p-10 lg:grid-cols-[1fr_auto]">
          <div>
            <h2 className="max-w-[26ch] text-[26px] font-medium leading-[1.3] tracking-tight text-fg">A planner that counts your real hours.</h2>
            <p className="mt-2.5 max-w-[52ch] text-[15px] leading-[1.6] text-fg-muted">
              First month free for students, then €24 per semester, never auto-charged. Plus is €9/mo or €84/yr. Free starts with 15 AI planning actions a month.
            </p>
          </div>
          <div className="flex flex-col items-stretch gap-3 text-center">
            <Link href="/signup" className="btn btn-gold h-12 px-5 text-[14px]">
              Start free
            </Link>
            <Link href="/pricing" className="btn h-12 px-5 text-[14px]">
              See pricing
            </Link>
            <span className="text-[12.5px] text-fg-muted">No card needed to start free.</span>
          </div>
        </section>
      </section>
    </MarketingShell>
  );
}
