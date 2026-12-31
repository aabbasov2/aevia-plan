import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { serializeJsonLd } from "./json-ld.ts";

// SEC-XSS-01 regression: JSON-LD must be script-escaped at every sink.
test("serializeJsonLd neutralizes script-breakout sequences", () => {
  const out = serializeJsonLd({ name: "</script><script>alert(1)</script>" });
  assert.ok(!out.includes("</script"), "no literal closing script tag survives");
  assert.ok(!out.includes("<"), "no raw < survives");
  assert.ok(!out.includes(">"), "no raw > survives");
  assert.ok(out.includes("\\u003c"), "< is unicode-escaped");
  // Still valid JSON that round-trips to the original value.
  assert.deepEqual(JSON.parse(out), { name: "</script><script>alert(1)</script>" });
});

test("serializeJsonLd escapes &, U+2028 and U+2029", () => {
  const out = serializeJsonLd({ text: "a & b\u2028c\u2029d" });
  assert.ok(!out.includes("&"), "no raw & survives");
  assert.ok(!out.includes("\u2028") && !out.includes("\u2029"));
  assert.deepEqual(JSON.parse(out), { text: "a & b\u2028c\u2029d" });
});

test("every dangerouslySetInnerHTML sink serializes via serializeJsonLd", () => {
  const sinkFiles = [
    "app/layout.tsx",
    "app/for-working-students/page.tsx",
    "app/compare/[slug]/page.tsx",
    "app/best-ai-planner-for-working-students/page.tsx",
    "app/guides/[slug]/page.tsx",
    "app/blog/[slug]/page.tsx",
    "app/faq/page.tsx",
  ];
  for (const file of sinkFiles) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const sinks = source.match(/dangerouslySetInnerHTML=\{\{\s*__html:\s*[^}]+\}\}/g) ?? [];
    assert.ok(sinks.length > 0, `${file} still has its JSON-LD sink`);
    for (const sink of sinks) {
      assert.ok(
        sink.includes("serializeJsonLd("),
        `${file} sink must use serializeJsonLd, got: ${sink}`,
      );
    }
    assert.ok(
      !/dangerouslySetInnerHTML=\{\{\s*__html:\s*JSON\.stringify/.test(source),
      `${file} must not inject raw JSON.stringify output`,
    );
  }
});
