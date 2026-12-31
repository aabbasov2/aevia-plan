import type { MetadataRoute } from "next";

// Public marketing surface. AI search/retrieval crawlers are explicitly
// allowed the same public pages as "*" (OAI-SearchBot, PerplexityBot,
// ClaudeBot/Claude-SearchBot feed AI answers; blocking them removes Aevia
// Plan from those answers). App/auth routes stay disallowed for everyone.
const ALLOW = [
  "/",
  "/for-working-students",
  "/best-ai-planner-for-working-students",
  "/guides",
  "/guides/",
  "/blog",
  "/blog/",
  "/pricing",
  "/faq",
  "/capacity-checker",
  "/compare",
  "/compare/",
  "/trial",
  "/et",
  "/privacy",
  "/terms",
  "/accessibility",
  "/llms.txt",
];
const DISALLOW = [
  "/api/",
  "/auth/",
  "/signin",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/onboarding",
  "/today",
  "/tasks",
  "/calendar",
  "/thoughts",
  "/aevia",
  "/projects",
  "/commitments",
  "/inbox",
  "/focus-world",
  "/settings/",
  "/pitch",
  "/plan",
  "/membership",
  "/admin/",
];
const AI_CRAWLERS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", allow: ALLOW, disallow: DISALLOW },
      ...AI_CRAWLERS.map((userAgent) => ({ userAgent, allow: ALLOW, disallow: DISALLOW })),
    ],
    sitemap: "https://aeviaplan.com/sitemap.xml",
  };
}
