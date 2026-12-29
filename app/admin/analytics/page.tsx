import type { Metadata } from "next";
import { aggregateAnalytics, analyticsAdmin, type AiUsageRow, type ProductEventRow } from "@/lib/analytics-server";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Analytics — Admin", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// Private founder dashboard. Fail-closed: only emails in ADMIN_EMAILS
// (comma-separated, server env) may view; unset = nobody.
export default async function AdminAnalyticsPage() {
  const allowed = (process.env.ADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  let email = "";
  try {
    const { data } = await (await createClient()).auth.getUser();
    email = (data.user?.email ?? "").toLowerCase();
  } catch { /* not signed in */ }
  if (!email || !allowed.includes(email)) {
    return <main className="mx-auto max-w-xl p-8"><h1 className="text-xl">Not available</h1>
      <p className="mt-2 text-sm text-fg-muted">Sign in with an admin account (ADMIN_EMAILS) to view analytics.</p></main>;
  }
  const admin = analyticsAdmin();
  if (!admin) return <main className="mx-auto max-w-xl p-8">Supabase service role not configured.</main>;
  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const [{ data: events }, { data: ai }, { count: profiles }, { data: billing }] = await Promise.all([
    admin.from("product_events").select("user_id,session_id,event,props,created_at").gte("created_at", since).limit(50000),
    admin.from("ai_usage_counters").select("user_id,day,count,calls,input_tokens,output_tokens,cost_micro_eur").gte("day", since.slice(0, 10)).limit(50000),
    admin.from("profiles").select("id", { count: "exact", head: true }),
    admin.from("billing_customers").select("plan,status").limit(10000),
  ]);
  const a = aggregateAnalytics((events ?? []) as ProductEventRow[], (ai ?? []) as AiUsageRow[]);
  const plans = (billing ?? []).reduce<Record<string, number>>((m, b) => {
    const k = `${b.plan}/${b.status}`; m[k] = (m[k] ?? 0) + 1; return m;
  }, {});
  const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4";
  return (
    <main className="mx-auto max-w-5xl space-y-6 p-6">
      <h1 className="text-2xl">Aevia analytics <span className="text-sm text-fg-muted">last 90 days, consent-gated events</span></h1>
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[["Users (profiles)", profiles ?? 0], ["DAU", a.dau], ["WAU", a.wau], ["MAU", a.mau],
          ["Sessions", a.sessions], ["Avg active min/session", a.sessionMinutesAvg?.toFixed(1) ?? "—"],
          ["AI calls", a.ai.calls], ["AI spend est.", `€${a.ai.costEur.toFixed(2)}`]].map(([k, v]) => (
          <div key={String(k)} className={card}><div className="text-2xl">{v}</div><div className="text-xs text-fg-muted">{k}</div></div>
        ))}
      </section>
      <section className={card}><h2 className="mb-2 font-medium">Funnel (unique actors)</h2>
        {a.funnel.map((f) => <div key={f.event} className="flex justify-between border-b border-white/5 py-1 text-sm"><span>{f.event}</span><span>{f.actors} <span className="text-fg-muted">({f.total} total)</span></span></div>)}
      </section>
      <section className={card}><h2 className="mb-2 font-medium">Retention</h2>
        {a.retention.map((r) => <div key={r.day} className="flex justify-between border-b border-white/5 py-1 text-sm"><span>D{r.day}</span><span>{r.rate === null ? "—" : `${(r.rate * 100).toFixed(0)}%`} <span className="text-fg-muted">({r.kept}/{r.cohort})</span></span></div>)}
      </section>
      <section className={card}><h2 className="mb-2 font-medium">Plans</h2>
        {Object.entries(plans).length === 0 ? <p className="text-sm text-fg-muted">No billing rows yet.</p> :
          Object.entries(plans).map(([k, v]) => <div key={k} className="flex justify-between py-1 text-sm"><span>{k}</span><span>{v}</span></div>)}
      </section>
      <section className={card}><h2 className="mb-2 font-medium">Top AI users (90d, pseudonymous id)</h2>
        {a.ai.topUsers.length === 0 ? <p className="text-sm text-fg-muted">No AI usage recorded yet (needs migration 202612290003).</p> :
          a.ai.topUsers.map((u) => <div key={u.userId} className="flex justify-between border-b border-white/5 py-1 text-sm">
            <span className="font-mono text-xs">{u.userId.slice(0, 8)}…</span>
            <span>{u.calls} calls · {u.tokens.toLocaleString()} tok · €{u.costEur.toFixed(3)}</span></div>)}
      </section>
      <p className="text-xs text-fg-muted">Traffic/referrers: Plausible dashboard (needs NEXT_PUBLIC_PLAUSIBLE_DOMAIN). Raw events pruned after 13 months.</p>
    </main>
  );
}
