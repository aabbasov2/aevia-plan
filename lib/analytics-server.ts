import { createClient as createAdminClient } from "@supabase/supabase-js";

// Server-only analytics writes/reads via service role. Every function is
// fail-soft: analytics must never break a user request. No prompt/task
// content, email or IP is ever stored here.
export function analyticsAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createAdminClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function recordProductEvent(input: {
  userId: string | null; sessionId: string; event: string;
  props: Record<string, string | number | boolean>;
}) {
  try {
    const admin = analyticsAdmin();
    if (!admin) return;
    await admin.from("product_events").insert({
      user_id: input.userId, session_id: input.sessionId,
      event: input.event, props: input.props,
    });
  } catch { /* table may not be migrated yet; never surface */ }
}

/** Per-user AI usage/spend ledger (legitimate interest: quota + cost control). */
export async function recordAiUsage(input: {
  userId: string; units: number; inputTokens: number;
  outputTokens: number; costMicroEur: number;
}) {
  if (!input.userId) return;
  try {
    const admin = analyticsAdmin();
    if (!admin) return;
    await admin.rpc("record_ai_usage", {
      p_user_id: input.userId, p_units: input.units,
      p_input_tokens: input.inputTokens, p_output_tokens: input.outputTokens,
      p_cost_micro_eur: input.costMicroEur,
    });
  } catch { /* fail-soft */ }
}

export type ProductEventRow = {
  user_id: string | null; session_id: string; event: string;
  props: Record<string, unknown> | null; created_at: string;
};
export type AiUsageRow = {
  user_id: string; day: string; count: number; calls: number;
  input_tokens: number; output_tokens: number; cost_micro_eur: number;
};

const DAY = 86_400_000;
const actor = (r: ProductEventRow) => r.user_id ?? `anon:${r.session_id}`;

/** Pure aggregates for the admin dashboard (unit-tested, no PII out). */
export function aggregateAnalytics(events: ProductEventRow[], ai: AiUsageRow[], nowMs = Date.now()) {
  const funnelOrder = ["signup_started", "signup_completed", "first_task_created", "first_plan_previewed", "first_plan_applied", "first_block_seen", "d7_return"];
  const funnel = funnelOrder.map((event) => ({
    event,
    actors: new Set(events.filter((e) => e.event === event).map(actor)).size,
    total: events.filter((e) => e.event === event).length,
  }));
  const activeSince = (days: number) =>
    new Set(events.filter((e) => nowMs - Date.parse(e.created_at) < days * DAY).map(actor)).size;
  // Retention: of actors whose first event was >=N days ago, share active on/after day N.
  const firstSeen = new Map<string, number>();
  for (const e of events) {
    const t = Date.parse(e.created_at), a = actor(e);
    if (!firstSeen.has(a) || t < firstSeen.get(a)!) firstSeen.set(a, t);
  }
  const retention = [1, 7, 30].map((n) => {
    const cohort = [...firstSeen.entries()].filter(([, t]) => nowMs - t >= n * DAY);
    const kept = cohort.filter(([a, t]) =>
      events.some((e) => actor(e) === a && Date.parse(e.created_at) >= t + n * DAY)).length;
    return { day: n, cohort: cohort.length, kept, rate: cohort.length ? kept / cohort.length : null };
  });
  const sessionMinutes = events
    .filter((e) => e.event === "session_time")
    .map((e) => Number(e.props?.active_minutes ?? 0)).filter((m) => m > 0 && m <= 24 * 60);
  const aiByUser = new Map<string, { calls: number; units: number; costMicroEur: number; tokens: number }>();
  for (const r of ai) {
    const u = aiByUser.get(r.user_id) ?? { calls: 0, units: 0, costMicroEur: 0, tokens: 0 };
    u.calls += r.calls; u.units += r.count; u.costMicroEur += r.cost_micro_eur;
    u.tokens += r.input_tokens + r.output_tokens;
    aiByUser.set(r.user_id, u);
  }
  const aiUsers = [...aiByUser.entries()]
    .map(([userId, u]) => ({ userId, ...u, costEur: u.costMicroEur / 1_000_000 }))
    .sort((a, b) => b.costMicroEur - a.costMicroEur);
  return {
    funnel, retention,
    dau: activeSince(1), wau: activeSince(7), mau: activeSince(30),
    sessions: new Set(events.map((e) => e.session_id)).size,
    sessionMinutesTotal: sessionMinutes.reduce((a, b) => a + b, 0),
    sessionMinutesAvg: sessionMinutes.length ? sessionMinutes.reduce((a, b) => a + b, 0) / sessionMinutes.length : null,
    ai: {
      users: aiUsers.length,
      calls: aiUsers.reduce((a, u) => a + u.calls, 0),
      costEur: aiUsers.reduce((a, u) => a + u.costEur, 0),
      topUsers: aiUsers.slice(0, 20),
    },
  };
}
