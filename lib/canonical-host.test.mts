import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Apex aeviaplan.com is the single canonical host. www must only ever
// appear as a redirect source, never as a canonical/sitemap/OG URL —
// otherwise Google picks www as canonical (GSC mismatch, Dec 2026).
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("canonical host is apex everywhere", () => {
  const layout = read("app/layout.tsx");
  assert.match(layout, /metadataBase: new URL\("https:\/\/aeviaplan\.com"\)/);
  // Root layout must not set canonical: it would be inherited by every
  // page without its own (legal/app pages pointing at homepage).
  assert.doesNotMatch(layout, /alternates:/);

  const home = read("app/page.tsx");
  assert.match(home, /canonical: "\/"/);

  for (const [file, path] of [
    ["app/privacy/page.tsx", "/privacy"],
    ["app/terms/page.tsx", "/terms"],
    ["app/accessibility/page.tsx", "/accessibility"],
    ["app/pricing/page.tsx", "/pricing"],
    ["app/for-working-students/page.tsx", "/for-working-students"],
    ["app/capacity-checker/page.tsx", "/capacity-checker"],
    ["app/compare/page.tsx", "/compare"],
    ["app/et/page.tsx", "/et"],
    ["app/trial/layout.tsx", "/trial"],
  ] as const) {
    assert.match(read(file), new RegExp(`canonical:\\s*"${path}"`), file);
  }

  const sitemap = read("app/sitemap.ts");
  assert.match(sitemap, /const b = "https:\/\/aeviaplan\.com";/);
  // homepage loc is bare apex, exactly matching rendered canonical href
  assert.match(sitemap, /\{ url: b, changeFrequency: "weekly", priority: 1/);
  assert.doesNotMatch(sitemap, /www\./);

  const robots = read("app/robots.ts");
  assert.match(robots, /sitemap: "https:\/\/aeviaplan\.com\/sitemap\.xml"/);

  const config = read("next.config.ts");
  assert.match(config, /value: "www\.aeviaplan\.com"/);
  assert.match(config, /destination: "https:\/\/aeviaplan\.com\/:path\*"/);
  assert.match(config, /permanent: true/);
});
