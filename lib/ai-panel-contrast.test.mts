import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const panel = readFileSync(new URL("../components/aevia/TodayCommandPanel.tsx", import.meta.url), "utf8");

// Regression guard for the 30 Dec 2026 light-theme screenshot: the Aevia AI
// panel hard-coded its dark palette (text-[#f2eadd], text-white/45,
// bg-[#0b0c0f] composer with a theme-token text colour), so in light mode the
// header sat at ~1.0:1 on the cream card and typed composer text at ~1.1:1.
// The panel now uses theme tokens; the floating window presentation keeps its
// dark look through the .ai-panel-dark token scope instead.

function block(selector: string): string {
  const start = css.indexOf(selector);
  assert.ok(start >= 0, `${selector} block missing from globals.css`);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  return css.slice(open, close);
}

function token(blockText: string, name: string): string {
  const match = blockText.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  assert.ok(match, `${name} is not a hex token`);
  return match[1];
}

function rgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];
}

function luminance(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(fg: string, bg: string): number {
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

function blend(fg: string, alpha: number, bg: string): string {
  const f = rgb(fg);
  const b = rgb(bg);
  return `#${f.map((c, i) => Math.round((c * alpha + b[i] * (1 - alpha)) * 255).toString(16).padStart(2, "0")).join("")}`;
}

const themes = {
  dark: block(":root"),
  light: block(".light"),
} as const;

// Every text/surface pair the panel relies on, per theme. The inline panel
// sits on .today-card, which is --surface at 58% over --bg.
const pairs: Array<[string, string, string]> = [
  ["header title / body text", "--fg", "card"],
  ["subtitle + chip labels", "--fg-muted", "card"],
  ["status text", "--fg-subtle", "card"],
  ["error status", "--danger", "card"],
  ["assistant + composer text on raised surface", "--fg", "--surface-2"],
  ["chip + busy text on raised surface", "--fg-muted", "--surface-2"],
  ["composer placeholder on raised surface", "--fg-subtle", "--surface-2"],
];

for (const [themeName, blockText] of Object.entries(themes)) {
  const card = blend(token(blockText, "--surface"), 0.58, token(blockText, "--bg"));
  for (const [label, fgName, bgName] of pairs) {
    const bg = bgName === "card" ? card : token(blockText, bgName);
    const ratio = contrast(token(blockText, fgName), bg);
    test(`${themeName}: panel ${label} meets WCAG AA body-text contrast`, () => {
      assert.ok(ratio >= 4.5, `${label} is ${ratio.toFixed(2)}:1 in ${themeName} theme (needs >= 4.5:1)`);
    });
  }
}

test("window presentation is token-scoped dark via .ai-panel-dark", () => {
  assert.match(panel, /ai-panel-dark fixed inset-y-3/);
  const scope = block(".ai-panel-dark");
  assert.equal(token(scope, "--fg"), token(themes.dark, "--fg"));
  assert.equal(token(scope, "--surface-2"), token(themes.dark, "--surface-2"));
});

test("panel body no longer hard-codes the dark palette", () => {
  // Scope to the panel JSX itself: the floating launcher pill above it is a
  // self-contained dark surface and may keep its near-white label.
  const panelJsx = panel.slice(panel.indexOf("const panel ="));
  assert.doesNotMatch(panelJsx, /text-\[#f2eadd\]|text-\[#f0e6d7\]|text-\[#f0e8dd\]/, "near-white heading text washes out on the light card");
  assert.doesNotMatch(panelJsx, /placeholder:text-white\//, "placeholder must follow the theme");
  assert.doesNotMatch(panelJsx, /bg-\[#0b0c0f\]/, "composer surface must follow the theme");
  assert.doesNotMatch(panelJsx, /bg-\[#111216\]/, "message bubbles must follow the theme");
});

test("the three reported spots use theme tokens", () => {
  // (1) header title + status
  assert.match(panel, /<h2 id="aevia-ai-title" className="text-\[17px\] font-medium text-fg">/);
  // (2) suggestion chips
  assert.match(panel, /rounded-full border border-border bg-\[var\(--surface-2\)\] px-3 py-1\.5 text-\[9px\] text-fg-muted/);
  // (3) composer: themed surface, token text + placeholder in both themes
  assert.match(panel, /rounded-\[15px\] border border-border bg-\[var\(--surface-2\)\]/);
  assert.match(panel, /text-fg caret-gold outline-none placeholder:text-fg-subtle/);
});
