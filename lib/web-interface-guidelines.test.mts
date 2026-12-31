// Source guards for the Web Interface Guidelines launch-relevant fixes
// (review 2026-12-31, fixes built 2026-12-31): global CSS anti-patterns,
// overlay scroll containment, Membership form semantics, and Intl-based
// date/currency formatting. Polish findings are intentionally not pinned.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

test("globals.css: .btn lists transition properties explicitly, never 'all'", () => {
  const css = read("app/globals.css");
  const btn = css.match(/\.btn \{[^}]*\}/)?.[0] ?? "";
  assert.match(btn, /transition: background-color 160ms ease, border-color 160ms ease, color 160ms ease, transform 160ms ease, opacity 160ms ease/);
  assert.doesNotMatch(css, /transition: all/);
});

test("globals.css: color-scheme declared for dark root and light theme", () => {
  const css = read("app/globals.css");
  assert.match(css, /:root \{\s*color-scheme: dark;/);
  assert.match(css, /\.light \{\s*color-scheme: light;/);
});

test("globals.css: touch-action manipulation + intentional tap highlight on interactive elements", () => {
  const css = read("app/globals.css");
  const base = css.slice(css.indexOf("@layer base"), css.indexOf("@layer components"));
  assert.match(base, /touch-action: manipulation/);
  assert.match(base, /-webkit-tap-highlight-color: transparent/);
});

test("overlays contain overscroll: Focus overlay, Library panel, account menu, DnD dialog", () => {
  const focus = read("components/today/FocusExperienceOverlay.tsx");
  assert.match(focus, /overflow-y-auto \[overscroll-behavior:contain\]/);
  const sidebar = read("components/shell/Sidebar.tsx");
  const hits = sidebar.match(/\[overscroll-behavior:contain\]/g) ?? [];
  assert.ok(hits.length >= 2, `Sidebar needs contain on Library panel + account menu, found ${hits.length}`);
  const dnd = read("components/shell/DndProvider.tsx");
  assert.match(dnd, /aria-label="Resolve scheduling conflict" className="[^"]*\[overscroll-behavior:contain\]/);
});

test("Membership: verification errors are inline FieldErrors, status is polite, first error focused", () => {
  const page = read("components/membership/MembershipPage.tsx");
  assert.match(page, /import \{ FieldError \} from "@\/components\/auth\/AuthShell"/);
  assert.match(page, /<FieldError id="uni-email-error"/);
  assert.match(page, /<FieldError id="uni-code-error"/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /setFieldError\(\{field:action==="start"\?"email":"code",message\}\)/);
  assert.match(page, /document\.getElementById\(action==="start"\?"uni-email":"uni-code"\)\?\.focus\(\)/);
  // No single catch-all message state remains.
  assert.doesNotMatch(page, /setMsg\(/);
});

test("Membership: uni inputs carry name + spellCheck off + example placeholders ending in …", () => {
  const page = read("components/membership/MembershipPage.tsx");
  assert.match(page, /id="uni-email" name="uni-email"[^>]*spellCheck=\{false\}[^>]*placeholder="you@university\.edu…"/);
  assert.match(page, /id="uni-code" name="uni-code"[^>]*spellCheck=\{false\}[^>]*placeholder="123456…"/);
});

test("Membership: refund amount uses Intl.NumberFormat, not hardcoded toFixed currency", () => {
  const page = read("components/membership/MembershipPage.tsx");
  assert.match(page, /new Intl\.NumberFormat\("en-GB",\{style:"currency",currency:"EUR"\}\)/);
  assert.match(page, /eur\.format\(d\.refundCents\/100\)/);
  assert.doesNotMatch(page, /€\$\{\(d\.refundCents\/100\)\.toFixed\(2\)\}/);
});

test("Today + Focus dates use Intl.DateTimeFormat, not hardcoded English date-fns patterns", () => {
  const today = read("app/today/page.tsx");
  assert.match(today, /new Intl\.DateTimeFormat\(undefined, \{ weekday: "long", day: "numeric", month: "long" \}\)/);
  assert.doesNotMatch(today, /"EEEE, d MMMM"/);
  const focus = read("components/today/FocusExperienceOverlay.tsx");
  assert.match(focus, /new Intl\.DateTimeFormat\(undefined, \{ weekday: "short", day: "numeric", month: "short" \}\)/);
  assert.doesNotMatch(focus, /"EEE, d MMM"/);
});
