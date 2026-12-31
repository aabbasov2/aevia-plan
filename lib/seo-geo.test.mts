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
import { FAQ_QUESTIONS, faqAnchor, faqPageJsonLd } from "./faq-page.ts";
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
  assert.match(llms, /15 AI planning actions a month/);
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

const sitemapPaths = () =>
  new Set(sitemap().map((e) => (e.url === "https://aeviaplan.com" ? "/" : e.url.replace("https://aeviaplan.com", ""))));

test("every aeviaplan.com link in llms.txt resolves to a live route (audit H1)", () => {
  const llms = read("public/llms.txt");
  const paths = sitemapPaths();
  const urls = [...llms.matchAll(/https:\/\/aeviaplan\.com[^\s)]*/g)].map((m) => m[0]);
  assert.ok(urls.length >= 15, "llms.txt should link the key pages");
  for (const u of urls) {
    const path = new URL(u).pathname;
    assert.ok(isPublicRoute(path) || paths.has(path), `llms.txt link 404s: ${u}`);
  }
  assert.doesNotMatch(llms, /notion-calendar-alternative/);
});

test("/faq is a public route, in the sitemap, allowed in robots, listed in llms.txt (audit H2)", () => {
  assert.ok(isPublicRoute("/faq"));
  assert.ok(sitemapPaths().has("/faq"), "sitemap missing /faq");
  const r = robots();
  const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
  for (const rule of rules) assert.ok([rule.allow ?? []].flat().includes("/faq"), "robots must allow /faq");
  assert.match(read("public/llms.txt"), /aeviaplan\.com\/faq\)/);
});

test("faq hub: 20 questions, schema mirrors the data, every link resolves", () => {
  assert.equal(FAQ_QUESTIONS.length, 20);
  const ld = faqPageJsonLd();
  assert.equal(ld.mainEntity.length, 20);
  for (const [i, item] of FAQ_QUESTIONS.entries()) {
    assert.equal(ld.mainEntity[i].name, item.q);
    assert.equal(ld.mainEntity[i].acceptedAnswer.text, item.a);
    assert.ok(faqAnchor(item.q).length > 3, `${item.q} anchor`);
  }
  const anchors = FAQ_QUESTIONS.map((i) => faqAnchor(i.q));
  assert.equal(new Set(anchors).size, anchors.length, "faq anchors unique");
  const paths = sitemapPaths();
  for (const item of FAQ_QUESTIONS)
    for (const l of item.links ?? []) assert.ok(paths.has(l.href) || isPublicRoute(l.href), `faq link dead: ${l.href}`);
  const all = JSON.stringify(FAQ_QUESTIONS);
  assert.doesNotMatch(all, /first semester free/i);
  assert.doesNotMatch(all, /LAUNCH30/);
  assert.doesNotMatch(all, /rota-photo-to-calendar|chatgpt-weekly-planner/);
});

test("homepage links /blog, /guides and the listicle (audit M2)", () => {
  const home = read("app/page.tsx");
  for (const href of ["/blog", "/guides", "/best-ai-planner-for-working-students", "/faq"])
    assert.ok(home.includes(`href="${href}"`), `homepage missing ${href}`);
});

test("blog titles carry the brand suffix once, via the layout template (audit M1)", () => {
  const index = read("app/blog/page.tsx");
  assert.match(index, /title: "Blog — Planning Methods for Working Students",/);
  const post = read("app/blog/[slug]/page.tsx");
  assert.match(post, /title: post\.title,/);
});

test("blog Article schema: founder Person author + dateModified (audit M4)", () => {
  const post = read("app/blog/[slug]/page.tsx");
  assert.match(post, /dateModified: post\.modifiedISO \?\? post\.dateISO/);
  assert.match(post, /"@type": "Person", "@id": "https:\/\/aeviaplan\.com\/#founder", name: "Aziz Abbasov"/);
  assert.doesNotMatch(post, /author: \{ "@type": "Organization"/);
  const brand = JSON.stringify(brandJsonLd());
  assert.match(brand, /"founder":\{"@type":"Person","@id":"https:\/\/aeviaplan\.com\/#founder","name":"Aziz Abbasov"\}/);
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
