"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles, X } from "lucide-react";

type AiDisclosureProps = {
  /** Separate keys let a screenshot warning appear even if the chat notice was dismissed. */
  storageKey?: string;
  children?: React.ReactNode;
  className?: string;
};

/**
 * First-use AI transparency notice. It stays visible until dismissed, then the
 * choice is remembered on this device. Dismissal is not consent to anything
 * new: the underlying processing is described in the Privacy Policy.
 */
export function AiDisclosure({ storageKey = "aevia-ai-disclosure-dismissed", children, className = "" }: AiDisclosureProps) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      setVisible(window.localStorage.getItem(storageKey) !== "true");
    } catch {
      setVisible(true);
    }
  }, [storageKey]);

  if (!visible) return null;

  return (
    <div role="note" aria-label="AI data disclosure" className={`flex items-start gap-2.5 rounded-xl border border-[var(--gold)]/25 bg-[var(--gold-soft)] px-3.5 py-3 text-[12px] leading-5 text-fg-muted ${className}`}>
      <Sparkles size={15} className="mt-0.5 shrink-0 text-gold" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        {children ?? (
          <>
            Aevia AI sends the text you enter and relevant planning context to <strong className="font-medium text-fg">OpenAI</strong>, our AI provider, to generate suggestions. Review AI output before relying on it.{" "}
          </>
        )}
        <Link href="/privacy" className="font-medium text-gold underline decoration-gold/40 underline-offset-2 hover:decoration-gold">
          Privacy Policy
        </Link>
      </p>
      <button
        type="button"
        aria-label="Dismiss AI disclosure"
        className="btn-ghost btn h-7 w-7 shrink-0 p-0"
        onClick={() => {
          try { window.localStorage.setItem(storageKey, "true"); } catch { /* dismissal still applies for this view */ }
          setVisible(false);
        }}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
