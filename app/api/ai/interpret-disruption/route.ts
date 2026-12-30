import { NextResponse } from "next/server";
import { requireAiUser } from "@/lib/api-guard";
import { isJsonObjectText, resolveToday, validTimeZone, validateDisruption } from "@/lib/ai-parse";
import { reserveAiCall } from "@/lib/ai-quota";
import { bodyTooLarge } from "@/lib/ai-request";
import { generateAiContent } from "@/lib/ai-provider";

export const maxDuration = 30;

const responseSchema = {
  type: "OBJECT",
  properties: {
    kind: { type: "STRING", enum: ["unavailable_window", "meeting_overrun", "clarification"] },
    date: { type: "STRING" },
    startTime: { type: "STRING" },
    endTime: { type: "STRING" },
    eventId: { type: "STRING" },
    newEndTime: { type: "STRING" },
    summary: { type: "STRING" },
    clarification: { type: "STRING" },
  },
  required: ["kind", "date", "startTime", "endTime", "eventId", "newEndTime", "summary", "clarification"],
} as const;

export async function POST(request: Request) {
  const guard = await requireAiUser(request);
  if (guard.response) return guard.response;
  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "Aevia AI is temporarily unavailable. Please try again later." }, { status: 503 });
  }

  if (bodyTooLarge(request.headers, 128 * 1024)) {
    return NextResponse.json({ error: "Send a valid description of what changed." }, { status: 400 });
  }
  let body: {
    message?: unknown;
    today?: unknown;
    timeZone?: unknown;
    workEndTime?: unknown;
    events?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send a valid description of what changed." }, { status: 400 });
  }

  if (typeof body.message !== "string" || !body.message.trim() || body.message.length > 2000) {
    return NextResponse.json({ error: "Describe the change in 1–2,000 characters." }, { status: 400 });
  }

  const today = resolveToday(body.today);
  const timeZone = validTimeZone(body.timeZone);
  const workEndTime = typeof body.workEndTime === "string" && /^\d{2}:\d{2}$/.test(body.workEndTime)
    ? body.workEndTime
    : "18:00";
  const cleanText = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
  const events = Array.isArray(body.events)
    ? body.events.slice(0, 100).flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const event = item as Record<string, unknown>;
        const id = cleanText(event.id, 80);
        const title = cleanText(event.title, 180);
        if (!id || !title) return [];
        return [{
          id,
          title,
          start: cleanText(event.start, 40),
          durationMinutes: Math.min(Math.max(Number(event.durationMinutes) || 0, 0), 1440),
          kind: cleanText(event.kind, 24),
        }];
      })
    : [];

  // Reserve tier quota + check spend ceiling only now, so validation
  // errors and deterministic shortcuts never consume AI allowance.
  const reservation = await reserveAiCall({
    userId: guard.userId,
    plan: guard.plan,
    idempotencyKey: request.headers.get("idempotency-key"),
  });
  if (!reservation.allowed) {
    return NextResponse.json(reservation.body, {
      status: reservation.status,
      headers: { "Retry-After": String(reservation.retryAfterSeconds) },
    });
  }

  try {
    const response = await generateAiContent({
      systemInstruction: {
        parts: [{ text: [
          "Interpret a user's report that their day or week changed, so a calendar can be replanned.",
          "Supported changes: a new unavailable time window, or a specific calendar meeting that ran late.",
          "For unavailable time, return the local date, startTime, and endTime as YYYY-MM-DD and HH:mm. If the user says they are unavailable for the rest of the day, use the supplied workEndTime as endTime.",
          "For a meeting overrun, select the matching eventId from the supplied calendar events, return its date and newEndTime, and leave startTime/endTime empty.",
          "Never invent a meeting or guess an ambiguous time. If the change cannot be represented confidently, set kind=clarification and ask one short question.",
          "Do not suggest or generate task schedules. The app's calendar planner will do that after validating your interpretation.",
        ].join(" ") }],
      },
      contents: [{ role: "user", parts: [{ text: [
        `Today: ${today}`,
        `Timezone: ${timeZone}`,
        `Workday ends: ${workEndTime}`,
        `User report: ${body.message.trim()}`,
        `Calendar events: ${JSON.stringify(events)}`,
      ].join("\n") }] }],
      generationConfig: { responseMimeType: "application/json", responseSchema, temperature: 0.1 },
    }, { route: "interpret-disruption", spendReserveMicroEur: reservation.spendReserveMicroEur, userId: guard.userId, onSpendRecorded: reservation.markSpendRecorded, validateText: isJsonObjectText });

    if (!response.ok) {
      await reservation.refund();
      const errorBody = await response.json().catch(() => null);
      console.error("OpenAI disruption interpretation failed", response.status, errorBody?.error?.code ?? "unknown");
      return NextResponse.json({ error: "Aevia couldn't interpret that change. Please try again." }, { status: 502 });
    }

    const payload = await response.json();
    const text = payload.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text ?? "").join("");
    if (!text) { await reservation.refund(); return NextResponse.json({ error: "Aevia AI returned an empty response. Please try again." }, { status: 502 }); }
    const parsed = JSON.parse(text);
    // Shared validator: enum kind, no past-date replan, no >1440m
    // overrun poison, no empty-clarification dead end. Every failure
    // is parseable-but-useless output: refund, UI-safe error.
    const validation = validateDisruption(parsed, { today, timeZone, events });
    if (!validation.ok) {
      await reservation.refund();
      return NextResponse.json({ error: validation.error }, { status: 502 });
    }
    return NextResponse.json(validation.value);
  } catch (error) {
    await reservation.refund();
    console.error("OpenAI disruption request failed", error instanceof Error ? error.name : "unknown error");
    return NextResponse.json({ error: "Aevia AI couldn't be reached just now. Please try again." }, { status: 502 });
  }
}
