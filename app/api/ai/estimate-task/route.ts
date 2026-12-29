import { NextResponse } from "next/server";
import { reserveAiCall } from "@/lib/ai-quota";
import { releaseAiSpendReserve, reserveAiSpend } from "@/lib/ai-spend";
import { generateGroqContent } from "@/lib/groq";
import { checkSharedRateLimit } from "@/lib/shared-rate-limit";
import { createClient } from "@/lib/supabase/server";
import { deterministicEstimate, sanitizeEstimate } from "@/lib/task-estimate";

export const maxDuration = 30;
const schema = { type: "OBJECT", properties: {
  title: { type: "STRING" }, durationMinutes: { type: "INTEGER" },
  sessionMinutes: { type: "INTEGER" }, deadline: { type: "STRING" },
  confidence: { type: "NUMBER" }, rationale: { type: "STRING" },
}, required: ["title", "durationMinutes", "sessionMinutes", "deadline", "confidence", "rationale"] } as const;

/**
 * Signup/onboarding estimate. The user often gives no length ("finish essay
 * by Friday") — AI estimates duration/sessions/deadline, shown editable with
 * confidence. Caps: signed-in users burn their tier quota (reserveAiCall,
 * incl. €50 spend ceiling); anonymous signup is IP-limited (3/day) plus the
 * same spend ceiling. Any cap/provider failure returns the deterministic
 * fallback with 200 — signup never blocks on AI.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== new URL(request.url).host) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  let body: { text?: unknown; timeZone?: unknown };
  try { body = await request.json(); } catch { return NextResponse.json({ error: "Send a task description." }, { status: 400 }); }
  const text = typeof body.text === "string" ? body.text.trim().slice(0, 200) : "";
  if (!text) return NextResponse.json({ error: "Describe the task first." }, { status: 400 });
  const tz = typeof body.timeZone === "string" && body.timeZone.length <= 80 ? body.timeZone : "UTC";
  const fallback = deterministicEstimate(text, new Date(), tz);
  if (!process.env.GROQ_API_KEY) return NextResponse.json(fallback);

  let userId = "";
  try { const { data } = await (await createClient()).auth.getUser(); userId = data.user?.id ?? ""; } catch { /* anonymous */ }
  let spendReserve = 0; let refund = async () => {};
  if (userId) {
    const r = await reserveAiCall({ userId, plan: "free", idempotencyKey: request.headers.get("idempotency-key") });
    if (!r.allowed) return NextResponse.json(fallback);
    spendReserve = r.spendReserveMicroEur; refund = r.refund;
  } else {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const limited = await checkSharedRateLimit(`estimate-signup:${ip}`, 3, 24 * 60 * 60_000, { failClosed: true });
    if (!limited.allowed) return NextResponse.json(fallback);
    const spend = await reserveAiSpend({});
    if (!spend.allowed) return NextResponse.json(fallback);
    spendReserve = spend.reserveMicro;
    refund = async () => { try { await releaseAiSpendReserve(spendReserve); } catch { /* fail-closed */ } };
  }
  try {
    const response = await generateGroqContent({
      systemInstruction: { parts: [{ text: [
        "Estimate how long a working student's task really takes. The user may not give a length — estimating is your job.",
        "Return total durationMinutes (realistic, include research/drafting/editing passes for writing), sessionMinutes 25-90, deadline as ISO datetime in the user's timezone or empty string if none stated, confidence 0-1 (low when vague), and a one-sentence rationale naming your assumption.",
        "If the user states a duration or deadline, keep it exactly and set confidence high. Never invent a deadline that was not stated.",
      ].join(" ") }] },
      contents: [{ role: "user", parts: [{ text: `Now: ${new Date().toISOString()}\nTimezone: ${tz}\nTask: ${text}` }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, temperature: 0.1, maxOutputTokens: 400 },
    }, { route: "estimate-task", spendReserveMicroEur: spendReserve, userId });
    if (!response.ok) { await refund(); return NextResponse.json(fallback); }
    const payload = await response.json();
    const raw = payload.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").join("");
    const parsed = JSON.parse(raw);
    // Explicit user-stated duration/deadline always wins over the model.
    if (fallback.confidence >= 0.9) parsed.durationMinutes = fallback.durationMinutes;
    if (fallback.deadline) parsed.deadline = fallback.deadline;
    return NextResponse.json(sanitizeEstimate(parsed, fallback));
  } catch { await refund(); return NextResponse.json(fallback); }
}
