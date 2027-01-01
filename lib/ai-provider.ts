import { recordAiSpend, type AiSpendScope } from "./ai-spend.ts";
import { recordAiUsage } from "./analytics-server.ts";

// OpenAI is the AI provider (migrated from Groq free tier, Aziz decision
// 2026-12-29; Felix finance report 2026-12-30; Luna across the board
// confirmed by Aziz 2026-12-30). Luna-first routing: gpt-6-luna is
// OpenAI's cheapest current model ($0.10/$0.50 per 1M input/output
// tokens, cached input $0.01 — developers.openai.com pricing, verified
// 2026-12-30) and accepts image input, so one model serves text and
// vision routes. gpt-5-mini/nano shut down 2026-12-11; do not use them.
// Terra ($1/$5) is the quality escalation tier only where Luna quality
// is proven insufficient — it is deliberately NOT an automatic fallback,
// so a transient Luna failure can never silently bill 10x.
//
// Env:
// - OPENAI_API_KEY: server-only project key (never NEXT_PUBLIC_).
// - OPENAI_BASE_URL: optional; default https://api.openai.com/v1. Set
//   to https://eu.api.openai.com/v1 only after OpenAI approves EU data
//   residency (requires ZDR/MAM approval + Modified Retention
//   amendment, +10% token price). Until then requests may be processed
//   outside the EEA and privacy copy must say so.
export const AI_TEXT_MODEL = "gpt-6-luna";
export const AI_VISION_MODEL = "gpt-6-luna";

// Retry only on transient statuses. Other 4xx (bad request, auth) would
// fail identically on a retry and only add billed attempts.
const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 2;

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

function toOpenAiRequest(payload: ModelRequestPayload, kind: "text" | "vision" | "extract") {
  const messages: Array<Record<string, unknown>> = [];
  const system = payload.systemInstruction?.parts?.map((part) => part.text ?? "").join("\n");
  if (system) messages.push({ role: "system", content: system });

  for (const entry of payload.contents ?? []) {
    // Only systemInstruction may set the system role. A caller-supplied
    // "system" content entry is demoted to user (security QA 2026-12-30:
    // the old converter promoted caller system roles into the prompt).
    const role = entry.role === "model" ? "assistant" : "user";
    const parts = entry.parts ?? [];
    const text = parts.flatMap((part) => typeof part.text === "string" ? [part.text] : []);
    const images = parts.flatMap((part) => part.inline_data?.mime_type && part.inline_data.data
      ? [{ type: "image_url", image_url: { url: `data:${part.inline_data.mime_type};base64,${part.inline_data.data}` } }]
      : []);
    const content = images.length ? [...text.map((item) => ({ type: "text", text: item })), ...images] : text.join("\n");
    messages.push({ role, content });
  }

  const generation = payload.generationConfig ?? {};
  // Cap output tokens for cost control even when a caller forgets to set
  // one. Vision extraction legitimately needs more room than text
  // interpretation. Reasoning tokens count toward this cap and bill as
  // output.
  // "extract" is the long-document profile (syllabus import): a whole
  // course structure is legitimately several thousand tokens of JSON.
  const outputCap = kind === "vision" ? 8192 : kind === "extract" ? 16384 : 4096;
  const requestedTokens = generation.maxOutputTokens;
  const maxCompletionTokens = Math.min(
    typeof requestedTokens === "number" && requestedTokens > 0 ? requestedTokens : 2048,
    outputCap,
  );
  const request: Record<string, unknown> = {
    messages,
    max_completion_tokens: maxCompletionTokens,
    // Never store completions application-side. (Abuse-monitoring logs
    // are separate: up to 30 days unless OpenAI approves ZDR/MAM.)
    store: false,
    // Luna defaults to medium reasoning; Aevia routes are extraction /
    // classification, so default to none (fastest, no reasoning tokens
    // billed) unless a caller explicitly asks for more. Temperature is
    // not sent: Luna rejects it whenever reasoning is enabled, and the
    // routes' low temperatures were determinism theatre next to strict
    // JSON schemas.
    reasoning_effort: generation.reasoningEffort ?? "none",
  };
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

export async function generateAiContent(
  payload: ModelRequestPayload,
  options: {
    timeoutMs?: number;
    /** "vision" = screenshot import, "extract" = long-document
     * extraction (syllabus). All kinds run on Luna. Default "text". */
    kind?: "text" | "vision" | "extract";
    /** Route tag for cost recording (no prompt content is logged). */
    route?: string;
    /** Return false to retry once (e.g. invalid JSON). */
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
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is not configured.");
  const baseUrl = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");

  const kind = options.kind ?? "text";
  const model = kind === "vision" ? AI_VISION_MODEL : AI_TEXT_MODEL;
  const request = toOpenAiRequest(payload, kind);
  // Two sequential attempts must fit the route's maxDuration (text routes
  // 30s, vision import 60s) with room for quota/spend bookkeeping, or the
  // platform kills the request mid-retry and refund never runs.
  const timeoutMs = options.timeoutMs ?? (kind === "vision" ? 25_000 : kind === "extract" ? 50_000 : 12_000);
  let lastError: unknown;
  let spendReserveMicroEur = options.spendReserveMicroEur ?? 0;
  // Allowance units are recorded once per user action, on the first
  // billed attempt. Retry attempts are real provider spend (their
  // tokens/cost are recorded per attempt below) but must not consume
  // a second allowance unit — the quota reservation charged exactly
  // one action, and the usage ledger has to agree with it.
  let usageUnitsRecorded = false;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const isLast = attempt === MAX_ATTEMPTS - 1;
    const body = JSON.stringify({ ...request, model });
    let response: Response;
    let responseBody: unknown;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      response = await fetch(`${baseUrl}/chat/completions`, {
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
      console.warn(`OpenAI ${model} request failed; ${isLast ? "no retry remains" : "retrying once"}.`, error instanceof Error ? error.name : "unknown error");
      continue;
    } finally {
      clearTimeout(timer);
    }
    const usage = (responseBody as {
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
    } | null)?.usage;
    if (response.ok || usage) {
      // Record every billed attempt, retries included. Awaited so the
      // ceiling counter is current before the next request checks it;
      // recordAiSpend never throws into the request path.
      const recorded = await recordAiSpend({
        model,
        route: options.route ?? "ai",
        inputTokens: usage?.prompt_tokens ?? 0,
        outputTokens: usage?.completion_tokens ?? 0,
        cachedInputTokens: usage?.prompt_tokens_details?.cached_tokens ?? 0,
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

    if (response.ok && options.validateText && !isLast) {
      const text = responseText(responseBody);
      if (text === null || !options.validateText(text)) {
        console.warn(`OpenAI ${model} returned unusable content; retrying once.`);
        continue;
      }
    }
    if (response.ok || !RETRYABLE_STATUSES.has(response.status) || isLast) {
      return new Response(JSON.stringify(response.ok ? toProviderResponse(responseBody) : responseBody), {
        status: response.status,
        headers: { "Content-Type": "application/json", "x-aevia-model": model },
      });
    }
    console.warn(`OpenAI ${model} returned ${response.status}; retrying once.`);
  }

  throw lastError instanceof Error ? lastError : new Error("Aevia AI is temporarily unavailable.");
}
