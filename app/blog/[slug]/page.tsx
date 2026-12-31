import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/MarketingShell";
import { RichText } from "@/components/blog/RichText";
import { BLOG_POSTS, getBlogPost, type BlogBlock } from "@/lib/blog-posts";
import { serializeJsonLd } from "@/lib/json-ld";

const INK_LINK = "font-semibold text-[#7a5a22] underline decoration-[#d8b26a] underline-offset-2";

function Block({ block }: { block: BlogBlock }) {
  switch (block.type) {
    case "p":
      return (
        <p className="mt-5 text-[16.5px] leading-[1.75] text-[#2b2822]">
          <RichText text={block.text} linkClassName={INK_LINK} />
        </p>
      );
    case "h3":
      return <h3 className="mt-9 text-[19px] font-semibold leading-[1.35] text-[#1c1a15]">{block.text}</h3>;
    case "list":
      return (
        <ul className="mt-5 list-disc space-y-2.5 pl-6 text-[16px] leading-[1.7] text-[#2b2822] marker:text-[#7a5a22]">
          {block.items.map((item) => (
            <li key={item.slice(0, 40)}>
              <RichText text={item} linkClassName={INK_LINK} />
            </li>
          ))}
        </ul>
      );
    case "pull":
      return (
        <blockquote className="my-10 px-1.5 text-center">
          <p className="serif text-[21px] font-medium leading-[1.45] text-[#1c1a15] sm:text-[25px]">&ldquo;{block.quote}&rdquo;</p>
          {block.cite ? (
            <cite className="mt-3 block text-[12.5px] not-italic uppercase tracking-[0.1em] text-[#5c564a]">{block.cite}</cite>
          ) : null}
        </blockquote>
      );
    case "facts":
      return (
        <>
          <div className="mt-8 grid gap-6 rounded-[10px] bg-[#0b0b0d] p-7 text-[#ede6d6] sm:grid-cols-3 sm:gap-6">
            {block.facts.map((f) => (
              <div key={f.label}>
                <div className="text-[34px] font-semibold leading-none tracking-tight">{f.value}</div>
                <div className="mt-2 text-[13px] leading-[1.55] text-[#a89f8d]">{f.label}</div>
              </div>
            ))}
          </div>
          <p className="mt-3.5 text-[13.5px] leading-[1.65] text-[#5c564a]">{block.note}</p>
        </>
      );
  }
}

export function generateStaticParams() {
  return BLOG_POSTS.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) return {};
  return {
    title: post.title,
    description: post.description,
    alternates: { canonical: `/blog/${slug}` },
    openGraph: {
      title: `${post.title} — Aevia Plan`,
      description: post.description,
      url: `https://aeviaplan.com/blog/${slug}`,
      siteName: "Aevia Plan",
      type: "article",
      publishedTime: post.dateISO,
      images: [{ url: "/opengraph-image", width: 1200, height: 630, alt: "Aevia Plan — AI planner for working students" }],
    },
    twitter: { card: "summary_large_image", title: post.title, description: post.description, images: ["/opengraph-image"] },
  };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = getBlogPost(slug);
  if (!post) notFound();
  const next = getBlogPost(post.nextSlug);
  const articleLd = {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: post.title,
    description: post.description,
    datePublished: post.dateISO,
    dateModified: post.modifiedISO ?? post.dateISO,
    author: { "@type": "Person", "@id": "https://aeviaplan.com/#founder", name: "Aziz Abbasov" },
    publisher: { "@type": "Organization", name: "Aevia Plan", url: "https://aeviaplan.com" },
    mainEntityOfPage: `https://aeviaplan.com/blog/${post.slug}`,
  };
  const faqLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: post.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
  };
  return (
    <MarketingShell>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(articleLd) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(faqLd) }} />
      <section className="mx-auto max-w-6xl px-5 pb-20 sm:px-8">
        <p className="pt-7 text-[13px] text-fg-muted">
          <Link href="/blog" className="text-fg-muted underline-offset-2 hover:underline">
            Blog
          </Link>{" "}
          &nbsp;/&nbsp; {post.category}
        </p>

        <article className="mt-5 rounded-[10px] bg-[#ede6d6] py-10 text-[#1c1a15] shadow-[0_24px_60px_rgba(0,0,0,0.45)] sm:py-[52px]">
          <div className="mx-auto max-w-[68ch] px-5 sm:px-7">
            <span className="inline-block rounded-full border border-[#7a5a22] px-3 py-1 text-[12px] font-bold tracking-[0.05em] text-[#7a5a22]">{post.category}</span>
            <h1 className="serif mt-5 text-[28px] font-semibold leading-[1.18] sm:text-[38px]">{post.title}</h1>
            <div className="mt-4 flex flex-wrap gap-3.5 border-b border-[#c9bda0] pb-6 text-[13px] text-[#5c564a]">
              <span>By the Aevia Plan team</span>
              <span>{post.date}</span>
              <span>{post.readMinutes} min read</span>
            </div>

            <p className="mt-7 text-[17.5px] leading-[1.7] text-[#2b2822] sm:text-[18.5px]">{post.lede}</p>

            <div className="mt-7 rounded-lg border border-[#c9bda0] bg-[#f3eddd] px-6 py-5">
              <h2 className="text-[14px] font-bold">At a glance</h2>
              <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-[15px] leading-[1.65] text-[#2b2822]">
                {post.glance.map((g) => (
                  <li key={g.slice(0, 40)}>
                    <RichText text={g} linkClassName={INK_LINK} />
                  </li>
                ))}
              </ul>
            </div>

            {post.sections.map((section) => (
              <section key={section.h}>
                <h2 className="mt-10 text-[24px] font-semibold leading-[1.3] tracking-tight">{section.h}</h2>
                {section.blocks.map((block, i) => (
                  <Block key={`${section.h}-${i}`} block={block} />
                ))}
              </section>
            ))}

            <nav aria-label="Keep going" className="mt-12 flex flex-col gap-3 border-t border-[#c9bda0] pt-7 text-[15px]">
              {post.links.map(([label, href]) => (
                <Link key={href + label} href={href} className={INK_LINK}>
                  {label}
                </Link>
              ))}
            </nav>

            <section className="mt-11 border-t border-[#c9bda0] pt-7">
              <h2 className="text-[24px] font-semibold leading-[1.3] tracking-tight">Frequently asked questions</h2>
              {post.faq.map(([q, a]) => (
                <div key={q} className="border-b border-[#c9bda0] py-[18px] last:border-b-0">
                  <h3 className="text-[16.5px] font-semibold leading-[1.45]">{q}</h3>
                  <p className="mt-2 text-[15px] leading-[1.7] text-[#33302a]">{a}</p>
                </div>
              ))}
            </section>

            <p className="mt-7 text-[13px] text-[#5c564a]">
              Written by Aevia Plan, December 2026. The worked numbers are examples with stated assumptions — run your own in the capacity checker.
            </p>
          </div>

          {next ? (
            <div className="mx-auto mt-9 max-w-[68ch] px-5 sm:px-7">
              <Link href={`/blog/${next.slug}`} className="block rounded-xl border border-[rgba(242,237,225,0.08)] bg-[#121214] p-6">
                <span className="text-[12px] font-semibold uppercase tracking-[0.1em] text-[#a89f8d]">Next in {next.category}</span>
                <span className="mt-2 block text-[19px] font-semibold leading-[1.35] text-[#ede6d6]">{next.title}</span>
              </Link>
            </div>
          ) : null}
        </article>

        <section className="mt-14 grid items-center gap-8 rounded-[14px] border border-[var(--border)] bg-[var(--surface)] p-7 sm:p-10 lg:grid-cols-[1fr_auto]">
          <div>
            <h2 className="max-w-[26ch] text-[26px] font-medium leading-[1.3] tracking-tight text-fg">{post.cta.heading}</h2>
            <p className="mt-2.5 max-w-[52ch] text-[15px] leading-[1.6] text-fg-muted">{post.cta.text}</p>
          </div>
          <div className="flex flex-col items-stretch gap-3 text-center">
            <Link href="/signup" className="btn btn-gold h-12 px-5 text-[14px]">
              Start free
            </Link>
            <Link href={post.cta.secondaryHref} className="btn h-12 px-5 text-[14px]">
              {post.cta.secondaryLabel}
            </Link>
            <span className="text-[12.5px] text-fg-muted">No card needed to start free.</span>
          </div>
        </section>
      </section>
    </MarketingShell>
  );
}
