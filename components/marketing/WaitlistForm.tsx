"use client";

import { useState, type FormEvent } from "react";
import { Check } from "lucide-react";

// Waitlist capture card for the private-launch landing (mockup set
// gate-stranger-view 2027-01-02 §1). Three states: the form, the success
// swap ("You're on the list.") and the friendly duplicate swap ("You're
// already on the list.") — a duplicate is never shown as an error.
type State =
  | { kind: "idle" }
  | { kind: "busy" }
  | { kind: "joined"; email: string }
  | { kind: "duplicate"; email: string }
  | { kind: "error"; message: string };

export function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>({ kind: "idle" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.kind === "busy") return;
    const trimmed = email.trim();
    setState({ kind: "busy" });
    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed, source: "landing" }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        status?: string;
        error?: string;
      };
      if (response.ok && data.status === "joined") {
        setState({ kind: "joined", email: trimmed });
      } else if (response.ok && data.status === "duplicate") {
        setState({ kind: "duplicate", email: trimmed });
      } else {
        setState({
          kind: "error",
          message: data.error ?? "Something went wrong. Please try again in a moment.",
        });
      }
    } catch {
      setState({
        kind: "error",
        message: "You appear to be offline. Check your connection and try again.",
      });
    }
  }

  if (state.kind === "joined" || state.kind === "duplicate") {
    return (
      <div className="card-raised p-6" role="status">
        <p className="flex items-center gap-2 text-[17px] font-medium text-fg">
          <Check size={18} className="shrink-0 text-gold" aria-hidden="true" />
          {state.kind === "joined" ? "You’re on the list." : "You’re already on the list."}
        </p>
        <p className="mt-3 text-[14px] leading-6 text-fg-muted">
          {state.kind === "joined" ? (
            <>We’ll email <span className="text-fg">{state.email}</span> as soon as signups open. That’s the only email we’ll send you before launch.</>
          ) : (
            <><span className="text-fg">{state.email}</span> is already waiting — no need to join twice. We’ll email you when signups open.</>
          )}
        </p>
      </div>
    );
  }

  return (
    <div className="card-raised p-6">
      <form onSubmit={submit} noValidate>
        <label htmlFor="waitlist-email" className="mb-1.5 block text-[12px] font-medium leading-4 tracking-[0.01em] text-fg">
          Email address
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id="waitlist-email"
            type="email"
            autoComplete="email"
            placeholder="you@university.edu"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={state.kind === "error"}
            aria-describedby={state.kind === "error" ? "waitlist-error" : undefined}
            className="h-12 w-full flex-1 rounded-[12px] border border-[var(--border)] bg-[var(--bg)] px-3.5 text-[15px] text-fg placeholder:text-fg-subtle focus:border-[var(--gold)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={state.kind === "busy"}
            className="btn btn-gold h-12 shrink-0 px-5 text-[14px] disabled:cursor-wait disabled:opacity-60"
          >
            {state.kind === "busy" ? "Joining…" : "Join the waitlist"}
          </button>
        </div>
        {state.kind === "error" ? (
          <p id="waitlist-error" role="alert" className="mt-3 text-[13px] leading-5 text-[var(--danger)]">
            {state.message}
          </p>
        ) : null}
      </form>
      <p className="mt-4 text-[12px] leading-5 text-fg-subtle">
        One email when we launch. No spam, and we never share your address.
      </p>
    </div>
  );
}
