import type { MetadataRoute } from "next";
import { BLOG_POSTS } from "../lib/blog-posts.ts";

// Public marketing routes only — app/admin/pitch routes are auth-gated
// (APP_ROUTES) and must never appear here.
export default function sitemap(): MetadataRoute.Sitemap {
  const b = "https://aeviaplan.com";
  const languages = { en: b, et: `${b}/et`, "x-default": b };
  return [
    { url: b, changeFrequency: "weekly", priority: 1, alternates: { languages } },
    { url: `${b}/for-working-students`, changeFrequency: "weekly", priority: 0.95 },
    { url: `${b}/best-ai-planner-for-working-students`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${b}/guides`, changeFrequency: "monthly", priority: 0.7 },
    ...["study-schedule-around-shifts", "how-many-hours-work-and-study", "planner-for-shift-workers-who-study"].map((g) => ({
      url: `${b}/guides/${g}`,
      changeFrequency: "monthly" as const,
      priority: 0.8,
    })),
    { url: `${b}/blog`, changeFrequency: "weekly", priority: 0.8 },
    ...BLOG_POSTS.map((p) => ({
      url: `${b}/blog/${p.slug}`,
      lastModified: new Date(p.dateISO),
      changeFrequency: "monthly" as const,
      priority: 0.75,
    })),
    { url: `${b}/capacity-checker`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${b}/trial`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${b}/pricing`, changeFrequency: "monthly", priority: 0.85 },
    { url: `${b}/faq`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${b}/compare`, changeFrequency: "monthly", priority: 0.8 },
    ...["notion", "motion", "reclaim", "fantastical", "calendly", "mystudylife", "sunsama", "akiflow"].map((n) => ({
      url: `${b}/compare/${n}-alternative`,
      changeFrequency: "monthly" as const,
      priority: 0.75,
    })),
    { url: `${b}/et`, changeFrequency: "weekly", priority: 0.9, alternates: { languages } },
    { url: `${b}/privacy`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${b}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${b}/accessibility`, changeFrequency: "yearly", priority: 0.3 },
  ];
}
