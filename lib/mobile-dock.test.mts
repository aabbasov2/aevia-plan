import test from "node:test"; import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read=(p:string)=>readFileSync(new URL(`../${p}`,import.meta.url),"utf8");

// Direction C floating dock (approved 2026-12-30): guards against regressing
// to the old slab bar — translucent blurred surface + whole-cell gold fill.
function mobileNav(sidebar: string): string {
  const start = sidebar.indexOf('aria-label="Primary"');
  assert.ok(start >= 0, "mobile nav exists");
  return sidebar.slice(start, sidebar.indexOf("</nav>", start));
}

test("mobile dock is a detached solid bar — no backdrop blur, no translucency", () => {
  const nav = mobileNav(read("components/shell/Sidebar.tsx"));
  assert.match(nav, /mobile-dock/);
  assert.match(nav, /rounded-\[26px\]/);
  assert.match(nav, /bg-\[var\(--surface-2\)\]/);
  assert.match(nav, /inset-x-3/);
  assert.match(nav, /env\(safe-area-inset-bottom\)/);
  assert.doesNotMatch(nav, /backdrop-blur/);
  assert.doesNotMatch(nav, /bg-\[var\(--surface\)\]\/95/);
});

test("no whole-cell gold-soft active fill anywhere in the shell nav", () => {
  assert.doesNotMatch(read("components/shell/SidebarItem.tsx"), /gold-soft/);
  assert.doesNotMatch(read("components/shell/Sidebar.tsx"), /gold-soft/);
});

test("dock items are 21px icons with 10.5px labels, active is gold text", () => {
  const sidebar = read("components/shell/Sidebar.tsx");
  const nav = mobileNav(sidebar);
  assert.match(nav, /size=\{21\}/);
  assert.doesNotMatch(nav, /size=\{16\}/);
  assert.match(nav, /text-\[10\.5px\]/);
  const item = read("components/shell/SidebarItem.tsx");
  assert.match(item, /min-h-\[54px\]/);
  assert.match(item, /active\s*\?\s*"font-semibold text-gold"/);
});

test("indicator rule is present, slides via transform, static under reduced motion", () => {
  const nav = mobileNav(read("components/shell/Sidebar.tsx"));
  assert.match(nav, /mobile-dock-rule/);
  assert.match(nav, /translateX\(\$\{dockIndex \* 100\}%\)/);
  assert.match(nav, /w-4 rounded-full bg-gold/);
  const css = read("app/globals.css");
  assert.match(css, /\.mobile-dock\{box-shadow:0 18px 44px rgba\(0,0,0,\.55\)/);
  assert.match(css, /\.light \.mobile-dock\{box-shadow:0 18px 40px rgba\(76,60,32,\.28\)/);
  assert.match(css, /\.mobile-dock::before\{[^}]*linear-gradient\(90deg,transparent,rgba\(216,178,106,\.35\),transparent\)/);
  assert.match(css, /\.mobile-dock-rule\{transition:transform \.24s cubic-bezier\(\.22,\.61,\.36,1\)\}/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.mobile-dock-rule\{transition:none\}\}/);
  const dockCss = css.slice(css.indexOf(".mobile-dock{"), css.indexOf(".mobile-dock-rule{"));
  assert.doesNotMatch(dockCss, /backdrop/);
});

test("app shell reserves scroll room so content clears the floating dock", () => {
  const shell = read("components/shell/AppShell.tsx");
  assert.match(shell, /pb-\[calc\(86px\+env\(safe-area-inset-bottom\)\)\]/);
  assert.match(shell, /md:pb-0/);
});
