import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../app/today/page.tsx", import.meta.url), "utf8");

test("scene menu is not clipped by the scene band", () => {
  const section = page.match(/<section aria-label="Scene and current time" className="([^"]+)"/)?.[1] ?? "";
  assert.doesNotMatch(section, /overflow-hidden/, "menu is taller than the band; clipping hides the bottom row");
  assert.match(page, /<div aria-hidden="true" className="absolute inset-0 overflow-hidden rounded-\[22px\]">/);
});

test("scene menu closes on outside pointer and Escape", () => {
  assert.match(page, /sceneMenuRef\.current\?\.contains\(event\.target as Node\)/);
  assert.match(page, /event\.key === "Escape"/);
});
