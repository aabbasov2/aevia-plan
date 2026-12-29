"use client";

import { useEffect, useState } from "react";
import { CreditCard } from "lucide-react";

type BillingStatus = {
  testModeEnabled: boolean;
  plusMonthlyEnabled?: boolean;
  plan: string;
  status: string;
  currentPeriodEnd: string | null;
  hasBillingAccount: boolean;
  studentVerified: boolean;
  studentExpiresAt: string | null;
};

// Billing is TEST-mode gated server-side; until Aziz wires test keys this
// card honestly shows "not enabled yet" and every button stays disabled.
export function BillingCard() {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [ack, setAck] = useState(false);

  useEffect(() => {
    fetch("/api/billing/status").then((r) => r.json()).then(setStatus).catch(() => setStatus(null));
  }, []);

  async function go(path: string, body?: Record<string, string | boolean>) {
    setBusy(path + (body?.plan ?? ""));
    setMessage(null);
    try {
      const response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const data = (await response.json()) as { url?: string; error?: string; withdrawn?: boolean; refundCents?: number };
      if (data.url) window.location.assign(data.url);
      else if (data.withdrawn) setMessage(`Withdrawn. Refund of €${((data.refundCents ?? 0) / 100).toFixed(2)} is on its way.`);
      else setMessage(data.error ?? "Billing is unavailable right now.");
    } catch {
      setMessage("Billing is unavailable right now.");
    } finally {
      setBusy(null);
    }
  }

  const enabled = Boolean(status?.testModeEnabled);
  const periodEnd = status?.currentPeriodEnd
    ? new Date(status.currentPeriodEnd).toLocaleDateString()
    : null;

  return (
    <section className="mt-7 rounded-2xl border border-[var(--border)] p-5" aria-label="Billing">
      <div className="flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--gold)]/15 text-gold">
          <CreditCard size={18} />
        </span>
        <div>
          <h2 className="text-[18px] font-medium text-fg">Plan &amp; billing</h2>
          <p className="mt-0.5 text-[12px] text-fg-muted">
            {status
              ? `Current plan: ${status.plan}${periodEnd ? ` until ${periodEnd}` : ""}.`
              : "Loading billing status…"}
            {status?.studentVerified && " Student status verified — first semester free."}
          </p>
        </div>
      </div>
      {!enabled && (
        <p className="mt-3 text-[12px] text-fg-muted">
          Paid plans are not enabled yet. Nothing can be charged. Plus will be €9/month
          or €84/year; Student €24/semester after the free first semester, never auto-charged.
        </p>
      )}
      {enabled && (
        <label className="mt-4 flex items-start gap-2 text-[12px] leading-5 text-fg-muted">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="mt-0.5" />
          <span>
            Start immediately. I understand I may withdraw within 14 days in Settings and
            receive a refund of the unused part (proportionate payment for days used).
          </span>
        </label>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn h-9 px-3" disabled={!enabled || !status?.plusMonthlyEnabled || !ack || busy !== null}
          onClick={() => go("/api/billing/checkout", { plan: "plus_monthly", withdrawalAcknowledged: true })}>
          {busy?.endsWith("plus_monthly") ? "Opening…" : "Plus — €9/month"}
        </button>
        <button type="button" className="btn h-9 px-3" disabled={!enabled || !ack || busy !== null}
          onClick={() => go("/api/billing/checkout", { plan: "plus_yearly", withdrawalAcknowledged: true })}>
          {busy?.endsWith("plus_yearly") ? "Opening…" : "Plus — €84/year (save €24)"}
        </button>
        <button type="button" className="btn h-9 px-3" disabled={!enabled || !ack || busy !== null || !status?.studentVerified}
          onClick={() => go("/api/billing/checkout", { plan: "student", withdrawalAcknowledged: true })}>
          {busy?.endsWith("student") ? "Opening…" : "Student semester — €24, no auto-renewal"}
        </button>
        {status?.hasBillingAccount && status.plan !== "free" && status.status === "active" && (
          <button type="button" className="btn h-9 px-3" disabled={!enabled || busy !== null}
            onClick={() => go("/api/billing/withdraw")}>
            Withdraw within 14 days
          </button>
        )}
        {status?.hasBillingAccount && (
          <button type="button" className="btn h-9 px-3" disabled={!enabled || busy !== null}
            onClick={() => go("/api/billing/portal")}>
            Manage billing
          </button>
        )}
      </div>
      {message && <p role="alert" className="mt-3 text-[12px] text-[#efa2ab]">{message}</p>}
    </section>
  );
}
