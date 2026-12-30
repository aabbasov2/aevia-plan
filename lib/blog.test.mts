// Blog guards (2026-12-30, direction C hybrid): posts are data-driven from
// lib/blog-posts.ts; every post is a public route, in the sitemap, allowed
// in robots and listed in llms.txt. FAQPage schema is built from the same
// faq strings the page renders, CTA wording is the current approved offer
// only, and every internal link in a post resolves to a live public route
// (a link to an unbuilt guide is a 404 with extra steps).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BLOG_CATEGORIES, BLOG_POSTS, getBlogPost } from "./blog-posts.ts";
import { isPublicRoute } from "./public-routes.ts";
import robots from "../app/robots.ts";
import sitemap from "../app/sitemap.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

function postHrefs(post: (typeof BLOG_POSTS)[number]): string[] {
  const hrefs = new Set<string>();
  const scan = (text: string) => {
    for (const m of text.matchAll(/\]\(([^)]+)\)/g)) hrefs.add(m[1]);
  };
  scan(post.lede);
  for (const g of post.glance) scan(g);
  for (const s of post.sections)
    for (const b of s.blocks) {
      if (b.type === "p") scan(b.text);
      if (b.type === "list") b.items.forEach(scan);
    }
  for (const [, href] of post.links) hrefs.add(href);
  hrefs.add(post.cta.secondaryHref);
  hrefs.add(`/blog/${post.nextSlug}`);
  return [...hrefs];
}

test("blog posts: data is complete, slugs unique, cross-references resolve", () => {
  assert.ok(BLOG_POSTS.length >= 2);
  const slugs = new Set(BLOG_POSTS.map((p) => p.slug));
  assert.equal(slugs.size, BLOG_POSTS.length);
  for (const post of BLOG_POSTS) {
    assert.ok(BLOG_CATEGORIES.includes(post.category), `${post.slug} category`);
    assert.ok(post.glance.length >= 3, `${post.slug} glance`);
    assert.ok(post.faq.length >= 3, `${post.slug} faq`);
    assert.ok(post.sections.length >= 3, `${post.slug} sections`);
    assert.ok(getBlogPost(post.nextSlug), `${post.slug} next -> ${post.nextSlug}`);
    assert.notEqual(post.nextSlug, post.slug);
  }
});

test("blog routes are public, in the sitemap, allowed in robots, listed in llms.txt", () => {
  assert.ok(isPublicRoute("/blog"));
  const urls = sitemap().map((e) => e.url);
  assert.ok(urls.some((u) => u.endsWith("/blog")), "sitemap missing /blog");
  const rules = robots().rules;
  const list = Array.isArray(rules) ? rules : [rules];
  for (const rule of list) {
    const allow = [rule.allow ?? []].flat();
    assert.ok(allow.includes("/blog") && allow.includes("/blog/"), "robots must allow /blog");
  }
  const llms = read("public/llms.txt");
  assert.match(llms, /aeviaplan\.com\/blog\)/);
  for (const post of BLOG_POSTS) {
    assert.ok(isPublicRoute(`/blog/${post.slug}`), `${post.slug} not public`);
    assert.ok(urls.some((u) => u.endsWith(`/blog/${post.slug}`)), `sitemap missing ${post.slug}`);
    assert.match(llms, new RegExp(`/blog/${post.slug}`), `llms.txt missing ${post.slug}`);
  }
});

test("blog pages carry FAQPage + Article schema and the current CTA wording only", () => {
  const postPage = read("app/blog/[slug]/page.tsx");
  assert.match(postPage, /FAQPage/);
  assert.match(postPage, /"Article"/);
  assert.match(postPage, /post\.faq\.map/);
  const index = read("app/blog/page.tsx");
  assert.match(index, /First month free for students, then €24 per semester, never auto-charged/);
  assert.match(index, /Plus is €9\/mo or €84\/yr/);
  for (const post of BLOG_POSTS) {
    assert.match(post.cta.text, /First month free for students, then €24 per semester, never auto-charged/);
    assert.match(post.cta.text, /Plus is €9\/mo or €84\/yr/);
  }
  for (const src of [postPage, index, JSON.stringify(BLOG_POSTS)]) {
    assert.doesNotMatch(src, /first semester free/i);
    assert.doesNotMatch(src, /free trial/i);
    assert.doesNotMatch(src, /14-day/i);
  }
});

test("every internal link in a blog post resolves to a live public route", () => {
  for (const post of BLOG_POSTS) {
    for (const href of postHrefs(post)) {
      assert.ok(href.startsWith("/"), `${post.slug}: external or malformed href ${href}`);
      assert.ok(isPublicRoute(href), `${post.slug}: href ${href} is not a public route`);
      if (href.startsWith("/blog/")) assert.ok(getBlogPost(href.slice(6)), `${post.slug}: blog href ${href} has no post`);
      if (href.startsWith("/guides/"))
        assert.match(read("app/guides/[slug]/page.tsx"), new RegExp(href.slice(8)), `${post.slug}: guide href ${href} not built`);
    }
  }
});
