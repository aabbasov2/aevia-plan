import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

// Anti-slop P1 fixes (audit 2026-12-30, fix previews 1 + 2). These guards
// pin the before-state out so the cream landing, the italic-serif headline
// word, the eyebrow label, and the theme-flipping consent banner cannot
// creep back in a later restyle.
test("landing + /trial are charcoal end to end (force-dark tokens)", () => {
  assert.match(read("app/page.tsx"), /force-dark/, "landing main must scope the dark token set");
  assert.match(read("app/trial/page.tsx"), /force-dark/, "/trial must scope the dark token set like the landing");
  assert.match(
    read("app/globals.css"),
    /\.force-dark\{--bg:#0b0b0d/,
    ".force-dark must carry the charcoal token values (same set as .ai-panel-dark)",
  );
});

test("landing headline: one sans headline, no italic word, no eyebrow", () => {
  const home = read("app/page.tsx");
  assert.doesNotMatch(home, /<em/, "no italic emphasis word anywhere on the landing");
  assert.doesNotMatch(home, /Planning for working students/, "eyebrow label over the headline is removed");
  assert.match(home, /You know the what\.<br \/>Aevia finds the when\./, "slogan stays, set in plain sans");
  assert.doesNotMatch(
    read("components/auth/AuthShell.tsx"),
    /<em>what\.<\/em>/,
    "auth left panel repeats the slogan — same italic-word tell removed there too",
  );
});

test("consent banner: dark tokens everywhere, in-flow reserved space on auth", () => {
  const banner = read("components/privacy/AnalyticsConsent.tsx");
  assert.match(banner, /force-dark/, "banner must scope dark tokens so it never flips cream on dark auth");
  assert.match(banner, /isAuthRoute/, "banner must branch on AuthShell routes");
  assert.match(banner, /relative z-50/, "auth mode renders in-flow (reserved layout space), not fixed over the form");
  assert.match(banner, /fixed bottom-\[calc\(4\.75rem\+env\(safe-area-inset-bottom\)\)\]/, "non-auth mode keeps the item-23 fixed dock above the mobile nav");
  const routes = read("lib/public-routes.ts");
  assert.match(routes, /export function isAuthRoute/);
  for (const route of ["/signin", "/signup", "/forgot-password", "/reset-password"]) {
    assert.ok(routes.includes(`"${route}"`), `${route} classified as an auth route`);
  }
});
