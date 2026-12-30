import { recordAiSpend, type AiSpendScope } from "./ai-spend.ts";
import { recordAiUsage } from "./analytics-server.ts";

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";

// Cost routing (Patch 4): GPT-OSS for text, Qwen for vision ONLY. Qwen on
// Groq is a preview model at roughly 6x GPT-OSS token prices (provider doc
// 2026-12-27); it must never serve text routes again. Each chain has at
// most two attempts, so one user request can bill at most two provider
// calls, and every billed attempt is cost-recorded (lib/ai-spend.ts).
export const GROQ_TEXT_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] as const;
export const GROQ_VISION_MODELS = ["qwen/qwen3.8-27b", "qwen/qwen3.6-27b"] as const;

// Retry/fallback only on transient statuses. Other 4xx (bad request, auth)
// would fail identically on the next model and only add billed attempts.
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

type ModelRequestPayload = {
  systemInstruction?: { parts?: Array<{ text?: string }> };
  contents?: Array<{ role?: string; parts?: Array<{ text?: string; inline_data?: { mime_type?: string; data?: string } }> }>;
  generationConfig?: {
    responseMimeType?: string;
    responseSchema?: Record<string, unknown>;
    temperature?: number;
    maxOutputTokens?: number;
    reasoningEffort?: string;
  };
};

function toJsonSchemaType(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toJsonSchemaType);
  if (!value || typeof value !== "object") {
    if (typeof value === "string") {
      const types: Record<string, string> = { OBJECT: "object", ARRAY: "array", STRING: "string", INTEGER: "integer", NUMBER: "number", BOOLEAN: "boolean", NULL: "null" };
      return types[value] ?? value;
    }
    return value;
  }
  const record = value as Record<string, unknown>;
  const converted = Object.fromEntries(Object.entries(record).map(([key, item]) => [key, toJsonSchemaType(item)]));
  if (record.type === "OBJECT" && record.properties && typeof record.properties === "object") {
    converted.additionalProperties = false;
  }
  return converted;
}

function toGroqRequest(payload: ModelRequestPayload, kind: "text" | "vision") {
  const messages: Array<Record<string, unknown>> = [];
  const system = payload.systemInstruction?.parts?.map((part) => part.text ?? "").join("\n");
  if (system) messages.push({ role: "system", content: system });

  for (const entry of payload.contents ?? []) {
    const role = entry.role === "model" ? "assistant" : entry.role === "system" ? "system" : "user";
    const parts = entry.parts ?? [];
    const text = parts.flatMap((part) => typeof part.text === "string" ? [part.text] : []);
    const images = parts.flatMap((part) => part.inline_data?.mime_type && part.inline_data.data
      ? [{ type: "image_url", image_url: { url: `data:${part.inline_data.mime_type};base64,${part.inline_data.data}` } }]
      : []);
    const content = images.length ? [...text.map((item) => ({ type: "text", text: item })), ...images] : text.join("\n");
    messages.push({ role, content });
  }

  const generation = payload.generationConfig ?? {};
  // Cap output tokens for cost control even when a caller forgets to set one.
  // Vision extraction legitimately needs more room than text interpretation.
  const outputCap = kind === "vision" ? 8192 : 4096;
  const requestedTokens = generation.maxOutputTokens;
  const maxCompletionTokens = Math.min(
    typeof requestedTokens === "number" && requestedTokens > 0 ? requestedTokens : 2048,
    outputCap,
  );
  const request: Record<string, unknown> = {
    messages,
    temperature: generation.temperature,
    max_completion_tokens: maxCompletionTokens,
  };
  if (generation.reasoningEffort) request.reasoning_effort = generation.reasoningEffort;
  if (generation.responseMimeType === "application/json") {
    if (generation.responseSchema) {
      request.response_format = {
        type: "json_schema",
        json_schema: {
          name: "aevia_response",
          strict: true,
          schema: toJsonSchemaType(generation.responseSchema),
        },
      };
    } else {
      request.response_format = { type: "json_object" };
    }
  }
  return request;
}

function responseText(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const content = (body as { choices?: Array<{ message?: { content?: unknown } }> })
    .choices?.[0]?.message?.content;
  return typeof content === "string" ? content : null;
}

function toProviderResponse(body: unknown): unknown {
  const content = responseText(body);
  if (content === null) return body;
  return { candidates: [{ content: { parts: [{ text: content }] } }] };
}

export async function generateGroqContent(
  payload: ModelRequestPayload,
  options: {
    timeoutMs?: number;
    /** "vision" is the only path allowed to reach Qwen. Default "text". */
    kind?: "text" | "vision";
    /** Route tag for cost recording (no prompt content is logged). */
    route?: string;
    /** Return false to fall through to the next model (e.g. invalid JSON). */
    validateText?: (text: string) => boolean;
    /** Spend reservation already counted; first billed attempt settles it. */
    spendReserveMicroEur?: number;
    onSpendRecorded?: () => void;
    /** Per-user usage/spend ledger (no content recorded). */
    userId?: string;
    /** Weighted quota units for this call (vision = 3). */
    units?: number;
    /** "anon" settles spend against the anon sub-ceiling too. */
    spendScope?: AiSpendScope;
  } = {},
): Promise<Response> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) throw new Error("GROQ_API_KEY is not configured.");

  const kind = options.kind ?? "text";
  const models: readonly string[] = kind === "vision" ? GROQ_VISION_MODELS : GROQ_TEXT_MODELS;
  const request = toGroqRequest(payload, kind);
  // Two sequential attempts must fit the route's maxDuration (text routes
  // 30s, vision import 60s) with room for quota/spend bookkeeping, or the
  // platform kills the request mid-fallback and refund never runs.
  const timeoutMs = options.timeoutMs ?? (kind === "vision" ? 25_000 : 12_000);
  let lastError: unknown;
  let spendReserveMicroEur = options.spendReserveMicroEur ?? 0;
  // Allowance units are recorded once per user action, on the first
  // billed attempt. Fallback attempts are real provider spend (their
  // tokens/cost are recorded per attempt below) but must not consume
  // a second allowance unit — the quota reservation charged exactly
  // one action, and the usage ledger has to agree with it.
  let usageUnitsRecorded = false;

  for (const [index, model] of models.entries()) {
    const body = JSON.stringify({ ...request, model });
    let response: Response;
    let responseBody: unknown;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      response = await fetch(GROQ_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body,
        signal: controller.signal,
      });
      // Timer stays armed through the body read: headers arriving fast
      // must not let a stalled body hang past the route budget.
      responseBody = await response.json().catch((error) => {
        if (controller.signal.aborted) throw error;
        return null;
      });
    } catch (error) {
      lastError = error;
      console.warn(`Groq ${model} request failed; ${index < models.length - 1 ? "trying fallback" : "no fallback remains"}.`, error instanceof Error ? error.name : "unknown error");
      continue;
    } finally {
      clearTimeout(timer);
    }
    const usage = (responseBody as { usage?: { prompt_tokens?: number; completion_tokens?: number } } | null)?.usage;
    if (response.ok || usage) {
      // Record every billed attempt, fallbacks included. Awaited so the
      // ceiling counter is current before the next request checks it;
      // recordAiSpend never throws into the request path.
      const recorded = await recordAiSpend({
        model,
        route: options.route ?? "ai",
        inputTokens: usage?.prompt_tokens ?? 0,
        outputTokens: usage?.completion_tokens ?? 0,
        reservedMicroEur: spendReserveMicroEur,
        scope: options.spendScope,
      });
      if (options.userId) {
        await recordAiUsage({
          userId: options.userId, units: usageUnitsRecorded ? 0 : (options.units ?? 1),
          inputTokens: usage?.prompt_tokens ?? 0,
          outputTokens: usage?.completion_tokens ?? 0,
          costMicroEur: recorded?.costMicroEur ?? 0,
        });
        usageUnitsRecorded = true;
      }
      spendReserveMicroEur = 0;
      options.onSpendRecorded?.();
    }

    const isLast = index === models.length - 1;
    if (response.ok && options.validateText && !isLast) {
      const text = responseText(responseBody);
      if (text === null || !options.validateText(text)) {
        console.warn(`Groq ${model} returned unusable content; trying ${models[index + 1]}.`);
        continue;
      }
    }
    if (response.ok || !RETRYABLE_STATUSES.has(response.status) || isLast) {
      return new Response(JSON.stringify(response.ok ? toProviderResponse(responseBody) : responseBody), {
        status: response.status,
        headers: { "Content-Type": "application/json", "x-aevia-model": model },
      });
    }
    console.warn(`Groq ${model} returned ${response.status}; trying ${models[index + 1]}.`);
  }

  throw lastError instanceof Error ? lastError : new Error("All Groq models are temporarily unavailable.");
}
