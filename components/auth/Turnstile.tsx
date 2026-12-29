"use client";
import { useEffect, useRef } from "react";

// Cloudflare Turnstile widget. Renders only when NEXT_PUBLIC_TURNSTILE_SITE_KEY
// is set. The token is verified by Supabase Auth (captchaToken), NOT by this
// app: Turnstile tokens are single-use, so an app-side pre-verify would
// consume the token and break Supabase's own check, while a pre-check that
// Supabase doesn't enforce could simply be skipped by calling Supabase
// directly. Consequence (launch gate): CAPTCHA only protects signup/reset
// if it is ALSO enabled in the Supabase dashboard (Auth -> Bot and Abuse
// Protection) with the matching secret key. Site key here + secret there,
// always together. See docs/production-runbook.md.
export const captchaConfigured = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);

type TurnstileApi = {
  render: (el: HTMLElement, options: unknown) => string;
  reset: (widgetId?: string) => void;
};

export function Turnstile({
  onToken,
  resetSignal = 0,
}: {
  onToken: (t: string) => void;
  /** Bump after a submit attempt: the old token is spent, get a fresh one. */
  resetSignal?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | undefined>(undefined);
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    const w = window as unknown as { turnstile?: TurnstileApi };
    const render = () => {
      if (!ref.current || widgetId.current) return;
      widgetId.current = w.turnstile?.render(ref.current, {
        sitekey: siteKey,
        callback: onToken,
        "expired-callback": () => onToken(""),
        "error-callback": () => onToken(""),
      });
    };
    if (w.turnstile) {
      render();
      return;
    }
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = render;
    document.head.appendChild(s);
  }, [siteKey, onToken]);
  useEffect(() => {
    if (!resetSignal) return;
    const w = window as unknown as { turnstile?: TurnstileApi };
    onToken("");
    if (widgetId.current) w.turnstile?.reset(widgetId.current);
  }, [resetSignal, onToken]);
  if (!siteKey) return null;
  return <div ref={ref} className="mt-4" aria-label="Human verification" />;
}
