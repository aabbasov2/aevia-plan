import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Inventory §10/P2 + §11: the web manifest must be installable —
// multiple icon sizes incl. 192 + 512, a theme_color, and an
// apple-touch-icon referenced from the layout. Icons were rasterised
// from the vector source public/favicon.svg (no fabricated artwork).

const manifest = readFileSync(new URL("../app/manifest.ts", import.meta.url), "utf8");
const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");

function pngSize(path: string): { width: number; height: number } {
  const buf = readFileSync(new URL(`../public/${path}`, import.meta.url));
  assert.equal(buf.subarray(1, 4).toString("ascii"), "PNG", `${path} is a PNG`);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

test("manifest declares theme_color and the install icon sizes", () => {
  assert.match(manifest, /theme_color: "#0b0b0d"/);
  for (const size of ["192x192", "256x256", "512x512"]) {
    assert.match(manifest, new RegExp(`sizes: "${size}"`), `manifest lists ${size}`);
  }
});

test("every manifest icon file exists at its declared size", () => {
  const declared: Array<[string, number]> = [
    ["icon-192.png", 192],
    ["favicon.png", 256],
    ["icon-512.png", 512],
  ];
  for (const [file, size] of declared) {
    assert.deepEqual(pngSize(file), { width: size, height: size }, file);
  }
});

test("layout references apple-touch-icon (180) and themeColor", () => {
  assert.match(layout, /apple: \[\{ url: "\/apple-touch-icon\.png"[^}]*sizes: "180x180"/);
  assert.deepEqual(pngSize("apple-touch-icon.png"), { width: 180, height: 180 });
  assert.match(layout, /themeColor: "#0b0b0d"/);
});
