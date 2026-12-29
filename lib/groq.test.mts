import assert from "node:assert/strict";
import test from "node:test";
import { GROQ_TEXT_MODELS, GROQ_VISION_MODELS } from "./groq.ts";

test("routing: GPT-OSS text only, Qwen vision only, max two attempts", () => {
  assert.ok(GROQ_TEXT_MODELS.every((m) => m.startsWith("openai/gpt-oss")));
  assert.ok(GROQ_VISION_MODELS.every((m) => m.startsWith("qwen/")));
  assert.ok(GROQ_TEXT_MODELS.length <= 2 && GROQ_VISION_MODELS.length <= 2);
});
