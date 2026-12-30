import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

// Guard for Aziz's 30 Dec 2026 call: the Aevia AI assistant avatar is the
// Arc mascot, not the Λ logo glyph. The swap is assistant-avatar ONLY —
// the Λ stays in the header wordmark, Membership card and marketing.

const panel = readFileSync(new URL("../components/aevia/TodayCommandPanel.tsx", import.meta.url), "utf8");
const mascot = readFileSync(new URL("../components/brand/AeviaMascot.tsx", import.meta.url), "utf8");
const wordmark = readFileSync(new URL("../components/brand/AeviaWordmark.tsx", import.meta.url), "utf8");
const membership = readFileSync(new URL("../components/membership/MembershipPage.tsx", import.meta.url), "utf8");

test("assistant panel uses the mascot for its avatar, never the Λ glyph", () => {
  assert.match(panel, /import \{ AeviaMascot \} from "@\/components\/brand\/AeviaMascot"/);
  assert.doesNotMatch(panel, /AeviaArc/, "the Λ logo glyph must not appear anywhere in the assistant panel");
  // Assistant-message avatar specifically (the inline glyph before content).
  assert.match(panel, /message\.role === "assistant" && <AeviaMascot size=\{18\} variant=\{mascotVariant\}/);
  // Header + welcome hero avatars too.
  assert.match(panel, /<AeviaMascot size=\{40\} variant=\{mascotVariant\} state=/);
  assert.match(panel, /<AeviaMascot size=\{72\} variant=\{mascotVariant\}/);
});

test("floating window + launcher use the on-dark mascot variant", () => {
  assert.match(panel, /mascotVariant = presentation === "window" \? "onDark" : "auto"/);
  assert.match(panel, /<AeviaMascot size=\{30\} variant="onDark" \/> Aevia AI/);
});

test("mascot component carries Maya's small-size geometry in both golds", () => {
  assert.match(mascot, /d="M 34 128 A 86 86 0 0 1 206 128"/, "thickened small-size arc path");
  assert.match(mascot, /strokeWidth="24"/);
  assert.match(mascot, /<circle cx="120" cy="112" r="15"/, "enlarged dot");
  assert.match(mascot, /standard: "#D0A747"/, "standard gold for light surfaces");
  assert.match(mascot, /onDark: "#E3C878"/, "light gold for charcoal surfaces");
  assert.match(mascot, /viewBox="0 0 240 160"/);
});

test("canonical mascot SVGs are in the repo under public/brand", () => {
  for (const name of ["arc-mascot.svg", "arc-mascot-40px.svg", "arc-mascot-on-dark.svg"]) {
    const url = new URL(`../public/brand/${name}`, import.meta.url);
    assert.ok(existsSync(url), `${name} missing from public/brand`);
    const svg = readFileSync(url, "utf8");
    assert.match(svg, /<svg[^>]*viewBox="0 0 240 160"/);
  }
  const small = readFileSync(new URL("../public/brand/arc-mascot-40px.svg", import.meta.url), "utf8");
  assert.match(small, /stroke="#D0A747" stroke-width="24"/);
  const onDark = readFileSync(new URL("../public/brand/arc-mascot-on-dark.svg", import.meta.url), "utf8");
  assert.match(onDark, /stroke="#E3C878" stroke-width="24"/);
});

test("Λ logo is unchanged outside the assistant avatar", () => {
  assert.match(wordmark, /<AeviaArc size=\{s\.arc\}/, "header wordmark keeps the Λ");
  assert.match(membership, /<AeviaArc size=\{44\}\/>/, "Membership card keeps the Λ");
});
