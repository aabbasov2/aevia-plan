// SEO/GEO technical guards (2026-12-30 plan): llms.txt with dated pricing
// facts, AI crawlers explicitly allowed, schema honesty (never fake
// ratings), new public pages registered in routes/sitemap/robots, and
// compare/listicle/guide pages carrying real HTML tables + visible FAQ
// that their FAQPage schema mirrors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { brandJsonLd } from "./brand-structured-data.ts";
import { isPublicRoute } from "./public-routes.ts";
import robots from "../app/robots.ts";
import sitemap from "../app/sitemap.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("llms.txt exists with dated pricing facts and entity statement", () => {
  assert.ok(existsSync(new URL("../public/llms.txt", import.meta.url)));
  const llms = read("public/llms.txt");
  assert.match(llms, /Aevia Plan is an AI planner for working students/);
  assert.match(llms, /1 month free, then €24 per semester/);
  assert.match(llms, /never auto-charged/);
  assert.match(llms, /€9 per month or €84 per year/);
  assert.match(llms, /15 AI planning actions per month/);
  assert.match(llms, /checked 30 December 2026/);
  assert.doesNotMatch(llms, /first semester free/i);
  assert.doesNotMatch(llms, /LAUNCH30/);
});

test("robots explicitly allows AI crawlers the public surface only", () => {
  const r = robots();
  const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
  const agents = rules.map((x) => x.userAgent).flat();
  for (const bot of ["GPTBot", "OAI-SearchBot", "ChatGPT-User", "ClaudeBot", "Claude-SearchBot", "PerplexityBot", "Perplexity-User", "Google-Extended"]) {
    assert.ok(agents.includes(bot), `robots missing ${bot}`);
  }
  for (const rule of rules) {
    const allow = [rule.allow ?? []].flat();
    const disallow = [rule.disallow ?? []].flat();
    assert.ok(allow.includes("/llms.txt") && allow.includes("/guides/"));
    assert.ok(disallow.includes("/api/") && disallow.includes("/admin/") && disallow.includes("/today"));
  }
});

test("brand schema: Organization sameAs, WebApplication offers, no fake ratings", () => {
  const json = JSON.stringify(brandJsonLd());
  assert.match(json, /"Organization"/);
  assert.match(json, /instagram\.com\/aeviaplan/);
  assert.match(json, /"WebApplication"/);
  assert.match(json, /"featureList"/);
  assert.doesNotMatch(json, /aggregateRating/);
  assert.doesNotMatch(json, /"review"/);
  assert.doesNotMatch(json, /first semester free/i);
});

test("new SEO pages are public routes and in the sitemap", () => {
  for (const p of ["/llms.txt", "/best-ai-planner-for-working-students", "/guides", "/guides/study-schedule-around-shifts", "/compare/sunsama-alternative"]) {
    assert.ok(isPublicRoute(p), `${p} not public`);
  }
  const urls = sitemap().map((e) => e.url);
  for (const u of ["/best-ai-planner-for-working-students", "/guides", "/guides/how-many-hours-work-and-study", "/compare/mystudylife-alternative", "/compare/akiflow-alternative"]) {
    assert.ok(urls.some((x) => x.endsWith(u)), `sitemap missing ${u}`);
  }
});

test("compare pages carry real HTML tables, dated prices and mirrored FAQ schema", () => {
  const src = read("app/compare/[slug]/page.tsx");
  assert.match(src, /<table/);
  assert.match(src, /FAQPage/);
  assert.match(src, /30 December 2026/);
  for (const slug of ["mystudylife-alternative", "sunsama-alternative", "akiflow-alternative"]) assert.match(src, new RegExp(slug.replace("-alternative", ""), "i"));
  assert.doesNotMatch(src, /first semester free/i);
});

test("listicle and guides carry tables, FAQ schema and no stale offer", () => {
  for (const p of ["app/best-ai-planner-for-working-students/page.tsx", "app/guides/[slug]/page.tsx", "app/guides/page.tsx"]) {
    const src = read(p);
    assert.doesNotMatch(src, /first semester free/i, p);
  }
  const list = read("app/best-ai-planner-for-working-students/page.tsx");
  assert.match(list, /<table/);
  assert.match(list, /FAQPage/);
  assert.match(list, /How we checked/);
  const guides = read("app/guides/[slug]/page.tsx");
  assert.match(guides, /<table/);
  assert.match(guides, /FAQPage/);
  assert.match(guides, /study-schedule-around-shifts/);
  assert.match(guides, /how-many-hours-work-and-study/);
  assert.match(guides, /planner-for-shift-workers-who-study/);
});
