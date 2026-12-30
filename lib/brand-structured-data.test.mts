import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { brandJsonLd, BRAND_SAME_AS, INDEXNOW_KEY, INDEXNOW_KEY_PATH } from "./brand-structured-data.ts";
import { isPublicRoute } from "./public-routes.ts";

test("Organization/WebSite carry name, alternateName, logo; sameAs only when claimed", () => {
  const graph = brandJsonLd()["@graph"] as Record<string, unknown>[];
  const org = graph.find((n) => n["@type"] === "Organization")!;
  const site = graph.find((n) => n["@type"] === "WebSite")!;
  for (const node of [org, site]) {
    assert.equal(node.name, "Aevia Plan");
    assert.ok((node.alternateName as string[]).includes("Aevia"));
    if (BRAND_SAME_AS.length) assert.deepEqual(node.sameAs, BRAND_SAME_AS);
    else assert.equal("sameAs" in node, false, "no invented sameAs profiles");
  }
  const logo = org.logo as Record<string, unknown>;
  assert.equal(logo["@type"], "ImageObject");
  assert.equal(logo.url, "https://aeviaplan.com/favicon.png");
  assert.equal((site.publisher as Record<string, unknown>)["@id"], org["@id"]);
});

test("IndexNow key file matches key and is a public route", () => {
  assert.match(INDEXNOW_KEY, /^[a-zA-Z0-9-]{8,128}$/);
  const body = readFileSync(new URL(`../public${INDEXNOW_KEY_PATH}`, import.meta.url), "utf8").trim();
  assert.equal(body, INDEXNOW_KEY);
  assert.equal(isPublicRoute(INDEXNOW_KEY_PATH), true);
});
