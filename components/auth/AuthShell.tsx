"use client";

import { ReactNode, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Eye, EyeOff, Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { motion, useReducedMotion } from "motion/react";
import { createClient } from "@/lib/supabase/client";
import { safeNextPath } from "@/lib/public-routes";
import { IconSwap, MorphText } from "@/components/ui/transitions";

export const authConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
);

export function useAuthParams() {
  const [params, setParams] = useState<{ next: string; email: string; error: string; configuration: string; accountDataDeleted: string; googleRevoked: string }>({
    next: "/today",
    email: "",
    error: "",
    configuration: "",
    accountDataDeleted: "",
    googleRevoked: "",
  });
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setParams({
      next: safeNextPath(search.get("next")),
      email: search.get("email") ?? "",
      error: search.get("error") ?? "",
      configuration: search.get("configuration") ?? "",
      accountDataDeleted: search.get("accountDataDeleted") ?? "",
      googleRevoked: search.get("googleRevoked") ?? "",
    });
  }, []);
  return params;
}

export function authHref(path: string, email: string, next: string) {
  const search = new URLSearchParams();
  if (email.trim()) search.set("email", email.trim());
  if (next && next !== "/today") search.set("next", next);
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export function isValidEmail(email: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

export function mapAuthError(error: { message?: string; status?: number } | null, fallback: string) {
  const message = (error?.message ?? "").toLowerCase();
  if (error?.status === 429 || message.includes("rate limit") || message.includes("too many")) {
    return "Too many attempts. Wait a minute, then try again.";
  }
  if (message.includes("fetch") || message.includes("network")) {
    return "You appear to be offline. Check your connection and try again.";
  }
  if (message.includes("expired") || message.includes("invalid") && message.includes("token")) {
    return "That code is wrong or has expired. Check it, or request a new one.";
  }
  return fallback;
}

export function useCooldown(seconds = 45) {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setRemaining((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining]);
  return { remaining, start: () => setRemaining(seconds) };
}

export function useHeadingFocus(step: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    ref.current?.focus();
  }, [step]);
  return ref;
}

const EASE = [0.22, 1, 0.36, 1] as const;
const ARC_PATH =
  "M6 52 C 20 52, 24 20, 32 12 C 40 20, 44 52, 58 52 C 46 46, 40 30, 32 22 C 24 30, 18 46, 6 52 Z";
const SPLASH_KEY = "aevia-auth-splash-at";
export const AUTH_REVEAL_KEY = "aevia-auth-reveal-at";
/** Legs extend (850ms) + flood (520ms) + hold before navigating. */
export const AUTH_SUCCESS_MS = 1550;

export function markAuthReveal() {
  try {
    window.sessionStorage.setItem(AUTH_REVEAL_KEY, String(Date.now()));
  } catch {
    // Reveal is decorative; navigation must never depend on it.
  }
}

function ArcMark({ drawn, watermark = false }: { drawn?: boolean; watermark?: boolean }) {
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={watermark ? "auth-watermark" : "auth-logo-glow"}
    >
      <defs>
        <linearGradient
          id={watermark ? "auth-wm-grad" : "auth-gold-grad"}
          x1="8"
          y1="52"
          x2="56"
          y2="12"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0" stopColor="#7A5A22" />
          <stop offset="0.5" stopColor="#D8B26A" />
          <stop offset="1" stopColor="#EFD9A8" />
        </linearGradient>
      </defs>
      <path className={watermark ? undefined : "auth-arc-fill"} fill={`url(#${watermark ? "auth-wm-grad" : "auth-gold-grad"})`} d={ARC_PATH} />
      {!watermark && drawn !== undefined ? (
        <path className="auth-arc-stroke" stroke="url(#auth-gold-grad)" d={ARC_PATH} />
      ) : null}
    </svg>
  );
}

const LEGS = [
  "M35 76 C 42 76, 44 60, 50 56 C 56 60, 58 76, 65 76 C 59 73, 56 65, 50 61 C 44 65, 41 73, 35 76 Z",
  "M-28 132 C 12 112, 30 32, 50 10 C 70 32, 88 112, 128 132 C 94 106, 70 56, 50 40 C 30 56, 6 106, -28 132 Z",
  "M-28 132 C 12 112, 30 32, 50 10 C 70 32, 88 112, 128 132 C 94 126, 70 122, 50 120 C 30 122, 6 126, -28 132 Z",
];
const legNums = (d: string) => (d.match(/-?\d+\.?\d*/g) ?? []).map(Number);
function legPath(v: number[]) {
  return `M${v[0]} ${v[1]} C ${v[2]} ${v[3]}, ${v[4]} ${v[5]}, ${v[6]} ${v[7]} C ${v[8]} ${v[9]}, ${v[10]} ${v[11]}, ${v[12]} ${v[13]} C ${v[14]} ${v[15]}, ${v[16]} ${v[17]}, ${v[18]} ${v[19]} C ${v[20]} ${v[21]}, ${v[22]} ${v[23]}, ${v[24]} ${v[25]} Z`;
}

/** Success: actual Arc legs lengthen past the corners and flood the screen. */
function AuthSuccessOverlay({ active }: { active: boolean }) {
  const pathRef = useRef<SVGPathElement>(null);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (!active || reduceMotion || !pathRef.current) return;
    const el = pathRef.current;
    let raf = 0;
    const morph = (from: string, to: string, duration: number, done?: () => void) => {
      const a = legNums(from);
      const b = legNums(to);
      const t0 = performance.now();
      const frame = (t: number) => {
        let k = Math.min(1, (t - t0) / duration);
        k = 1 - Math.pow(1 - k, 5);
        el.setAttribute("d", legPath(a.map((x, i) => +(x + (b[i] - x) * k).toFixed(2))));
        if (k < 1) raf = requestAnimationFrame(frame);
        else done?.();
      };
      raf = requestAnimationFrame(frame);
    };
    morph(LEGS[0], LEGS[1], 850, () => morph(LEGS[1], LEGS[2], 520));
    return () => cancelAnimationFrame(raf);
  }, [active, reduceMotion]);
  if (!active) return null;
  return (
    <div className="auth-success" data-on="true" aria-hidden="true">
      <div className="auth-success-cover" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <defs>
          <linearGradient id="auth-legs-grad" x1="0" y1="100" x2="100" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0" stopColor="#7A5A22" />
            <stop offset="0.5" stopColor="#D8B26A" />
            <stop offset="1" stopColor="#EFD9A8" />
          </linearGradient>
        </defs>
        <path ref={pathRef} fill="url(#auth-legs-grad)" d={reduceMotion ? LEGS[2] : LEGS[0]} />
      </svg>
    </div>
  );
}

/**
 * Mounted by AppShell after a successful sign-in: the charcoal cover opens
 * through the Arc triangle, revealing Today underneath.
 */
export function AuthRevealOverlay() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let fresh = false;
    try {
      const at = Number(window.sessionStorage.getItem(AUTH_REVEAL_KEY) ?? 0);
      fresh = at > 0 && Date.now() - at < 15000;
      if (fresh) window.sessionStorage.removeItem(AUTH_REVEAL_KEY);
    } catch {
      fresh = false;
    }
    if (!fresh && document.cookie.includes("aevia-auth-reveal=1")) {
      fresh = true;
      document.cookie = "aevia-auth-reveal=; path=/; max-age=0";
    }
    if (!fresh) return;
    setShow(true);
    const timer = window.setTimeout(() => setShow(false), 750);
    return () => window.clearTimeout(timer);
  }, []);
  if (!show) return null;
  return <div className="auth-reveal" aria-hidden="true" />;
}

export function AuthStep({ stepKey, children }: { stepKey: string; children: ReactNode }) {
  return (
    <div key={stepKey} className="auth-step">
      {children}
    </div>
  );
}

function AuthThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isDark = mounted ? resolvedTheme === "dark" : true;
  return (
    <button
      type="button"
      onClick={() => {
        const next = isDark ? "light" : "dark";
        const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
        if (doc.startViewTransition && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          doc.startViewTransition(() => setTheme(next));
        } else {
          setTheme(next);
        }
      }}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      className="flex h-9 w-9 items-center justify-center rounded-[10px] text-[#a8a29a] transition-colors duration-[160ms] hover:text-[#ede6d6] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)]"
    >
      <motion.span
        key={isDark ? "moon" : "sun"}
        initial={{ rotate: -30, opacity: 0 }}
        animate={{ rotate: 0, opacity: 1 }}
        transition={{ duration: 0.2, ease: EASE }}
        className="flex"
      >
        <IconSwap swapKey={isDark ? "moon" : "sun"}>{isDark ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}</IconSwap>
      </motion.span>
    </button>
  );
}

export function AuthShell({
  children,
  intent,
  hideThemeToggle = false,
  success = false,
}: {
  children: ReactNode;
  intent?: string;
  hideThemeToggle?: boolean;
  success?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  // Splash plays once per auth visit; step/route morphs after that settle
  // instantly so sign in <-> sign up <-> code share one card.
  const [phase, setPhase] = useState<"splash" | "settled">("splash");
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    let replay = true;
    try {
      const at = Number(window.sessionStorage.getItem(SPLASH_KEY) ?? 0);
      replay = !(at > 0 && Date.now() - at < 10 * 60 * 1000);
      window.sessionStorage.setItem(SPLASH_KEY, String(Date.now()));
    } catch {
      replay = true;
    }
    if (reduceMotion || !replay) {
      setDrawn(true);
      setPhase("settled");
      return;
    }
    const raf = requestAnimationFrame(() => setDrawn(true));
    const settle = window.setTimeout(() => setPhase("settled"), 700);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settle);
    };
  }, [reduceMotion]);
  const settled = phase === "settled";
  return (
    <main id="main-content" tabIndex={-1} className="auth-stage relative min-h-[100dvh]">
      <div className="auth-panel" data-settled={settled} aria-hidden="true">
        <ArcMark watermark />
        <div className="auth-panel-shade" />
        <p className="auth-tagline">
          You know the <em>what.</em>
          <br />
          Aevia finds the when.
          {intent?.trim() ? (
            <span className="mt-4 block text-[14px] font-normal leading-5 text-[#d8c9ae]">
              Making time for: {intent.trim()}
            </span>
          ) : null}
        </p>
      </div>
      <Link
        href="/"
        aria-label="Aevia home"
        className="auth-logo rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)]"
        data-settled={settled}
        data-drawn={drawn}
      >
        <ArcMark drawn={drawn} />
        <span className="auth-wordmark" aria-hidden="true">
          <span className="auth-wordmark-name">
            {["Λ", "E", "V", "I", "Λ"].map((letter, i) => (
              <span
                key={i}
                className={letter === "V" ? "v" : undefined}
                style={{ animationDelay: `${180 + i * 55}ms` }}
              >
                {letter}
              </span>
            ))}
          </span>
          <span className="auth-wordmark-plan">PLAN</span>
        </span>
      </Link>
      {!hideThemeToggle ? (
        <div className="absolute right-4 top-4 z-[6]">
          <AuthThemeToggle />
        </div>
      ) : null}
      <section className="auth-card-wrap">
        <div className="auth-card" data-settled={settled}>
          {children}
        </div>
      </section>
      <div className="auth-edge" data-on={!settled || success} aria-hidden="true" />
      <AuthSuccessOverlay active={success} />
    </main>
  );
}

export function AuthHeading({
  headingRef,
  title,
  subcopy,
}: {
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
  title: string;
  subcopy?: string;
}) {
  return (
    <div>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="text-[31px] font-[350] leading-[37px] tracking-[-0.02em] outline-none [text-wrap:balance]"
      >
        {title}
      </h1>
      {subcopy ? <p className="mt-2 text-[14px] leading-[22px] text-fg-subtle">{subcopy}</p> : null}
    </div>
  );
}

export const inputClass =
  "h-[50px] w-full rounded-[12px] border border-[#333338] bg-[#1a1a1d] px-3.5 text-[16px] leading-6 text-[#ede6d6] shadow-[inset_0_1px_3px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(239,217,168,0.05)] placeholder:text-[#a8a29a]/70 transition-[border-color,box-shadow] duration-[140ms] focus:border-[var(--gold)] focus:outline-none focus:ring-[3px] focus:ring-[rgba(216,178,106,0.18)] aria-[invalid=true]:border-[var(--danger)]";
export const primaryButtonClass =
  "flex h-[50px] w-full items-center justify-center gap-2 rounded-[12px] bg-[linear-gradient(135deg,#e7ca87_0%,#d8b26a_48%,#c49a55_78%,#b98b48_100%)] px-4 text-[14px] font-semibold leading-[22px] text-[#241703] shadow-[0_10px_28px_rgba(216,178,106,0.22),inset_0_1px_0_rgba(255,246,220,0.65)] transition-[filter,transform,opacity] duration-[160ms] ease-[cubic-bezier(.22,1,.36,1)] hover:brightness-105 motion-safe:hover:-translate-y-px active:translate-y-0 active:scale-[0.985] active:duration-[80ms] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold)] disabled:cursor-wait disabled:opacity-60";
export const secondaryButtonClass =
  "flex h-[50px] w-full items-center justify-center gap-2.5 rounded-[12px] border border-[#333338] bg-[#1a1a1d] px-4 text-[14px] font-medium leading-[22px] text-[#ede6d6] transition-[background-color,transform,opacity] duration-[160ms] ease-[cubic-bezier(.22,1,.36,1)] hover:bg-[#202024] active:scale-[0.985] active:duration-[80ms] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold)] disabled:cursor-wait disabled:opacity-60";
export const linkClass =
  "rounded-sm font-medium text-[#d8b26a] underline underline-offset-4 transition-colors duration-[160ms] hover:text-[#efd9a8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)]";
export const labelClass = "mb-1.5 block text-[12px] font-medium leading-4 tracking-[0.01em]";

export function PrimaryButton({
  busy,
  busyLabel,
  children,
  className = "",
}: {
  busy: boolean;
  busyLabel: string;
  children: ReactNode;
  className?: string;
}) {
  const reduceMotion = useReducedMotion();
  return (
    <button type="submit" disabled={busy} aria-busy={busy} className={`${primaryButtonClass} ${className}`}>
      {busy ? (
        <>
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-[18px] w-[18px] shrink-0">
            <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" opacity="0.3" />
            <circle
              cx="10"
              cy="10"
              r="7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              className={/signed in|welcome/i.test(busyLabel) ? "ring-close" : reduceMotion ? "" : "animate-[spin_700ms_linear_infinite] origin-center"}
              strokeDasharray={/signed in|welcome/i.test(busyLabel) ? undefined : "30 14"}
            />
            {/signed in|welcome/i.test(busyLabel) ? (
              <path d="M6.5 10.4 9 12.8 13.6 7.6" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="check-draw" />
            ) : null}
          </svg>
          <MorphText text={busyLabel} />
        </>
      ) : typeof children === "string" ? (
        <MorphText text={children} />
      ) : (
        children
      )}
    </button>
  );
}

export function FieldError({ id, message }: { id: string; message?: string }) {
  const reduceMotion = useReducedMotion();
  if (!message) return null;
  return (
    <motion.p
      id={id}
      role="alert"
      initial={reduceMotion ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: EASE }}
      className="mt-1.5 text-[12px] leading-[18px] text-[var(--danger)]"
    >
      {message}
    </motion.p>
  );
}

export function FormError({ message }: { message?: string }) {
  const reduceMotion = useReducedMotion();
  if (!message) return null;
  return (
    <motion.p
      role="alert"
      initial={reduceMotion ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, ease: EASE }}
      className="rounded-[10px] border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3.5 py-3 text-[14px] leading-5 text-[var(--danger)]"
    >
      {message}
    </motion.p>
  );
}

export function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  hint,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  hint?: string;
  error?: string;
}) {
  const [visible, setVisible] = useState(false);
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      <span className="relative block">
        <input
          id={id}
          className={`${inputClass} pr-16`}
          type={visible ? "text" : "password"}
          name="password"
          autoComplete={autoComplete}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          aria-pressed={visible}
          aria-controls={id}
          onClick={() => setVisible((current) => !current)}
          className="absolute inset-y-0 right-1 flex items-center gap-1 rounded-md px-2 text-[13px] font-medium text-fg-muted transition-colors duration-[160ms] hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--gold)]"
        >
          <IconSwap swapKey={visible ? "hide" : "show"}>{visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}</IconSwap>
          {visible ? "Hide" : "Show"}
        </button>
      </span>
      {hint ? (
        <p id={`${id}-hint`} className="mt-1.5 text-[12px] leading-[18px] text-fg-muted">
          {hint}
        </p>
      ) : null}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export function EmailField({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        Email
      </label>
      <input
        id={id}
        className={inputClass}
        type="email"
        name="email"
        autoComplete="email"
        inputMode="email"
        placeholder="you@example.com"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export type CodeState = "idle" | "checking" | "correct" | "wrong";

export function CodeField({
  id,
  value,
  onChange,
  error,
  state = "idle",
  attempts = 0,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  state?: CodeState;
  attempts?: number;
}) {
  const digits = Array.from({ length: 6 }, (_, i) => value[i] ?? "");
  const status =
    state === "checking" ? "Checking code" : state === "correct" ? "Code confirmed" : state === "wrong" ? "That code did not match" : "";
  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        6-digit code
      </label>
      <div className="otp" data-state={state} data-filled={value.length}>
        <div className="otp-slots" aria-hidden="true">
          {digits.map((digit, i) => (
            <span key={i} className="otp-slot" data-active={i === Math.min(value.length, 5) && state === "idle"} style={{ ["--i" as string]: i }}>
              <span className="otp-digit">{digit}</span>
            </span>
          )).flatMap((slot, i) => (i === 2 ? [slot, <span key="dash" className="otp-dash" aria-hidden="true" />] : [slot]))}
        </div>
        <span className="otp-seam" aria-hidden="true"><span className="otp-bang">!</span></span>
        <svg className="otp-check" viewBox="0 0 96 72" aria-hidden="true">
          <defs>
            <linearGradient id={`${id}-otp-gold`} x1="8" y1="62" x2="88" y2="10" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#7A5A22" />
              <stop offset="0.5" stopColor="#D8B26A" />
              <stop offset="1" stopColor="#EFD9A8" />
            </linearGradient>
          </defs>
          <path d="M14 40 L38 60 L82 14" fill="none" stroke={`url(#${id}-otp-gold)`} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <input
          id={id}
          className="otp-input"
          type="text"
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={6}
          aria-label="6-digit code"
          aria-invalid={Boolean(error) || state === "wrong"}
          aria-describedby={[error ? `${id}-error` : "", attempts > 0 ? `${id}-attempts` : ""].filter(Boolean).join(" ") || undefined}
          value={value}
          onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
        />
      </div>
      <p className="sr-only" role="status" aria-live="polite">{status}</p>
      {attempts > 0 ? (
        <p id={`${id}-attempts`} className="mt-2 text-[12px] leading-[18px] text-fg-muted">
          Attempts: {attempts}{state === "wrong" ? " — check the digits, or request a new code below." : ""}
        </p>
      ) : null}
      <FieldError id={`${id}-error`} message={error} />
    </div>
  );
}

export function GoogleButton({ next, onError }: { next: string; onError: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function signInWithGoogle() {
    if (busy || !authConfigured) return;
    setBusy(true);
    try {
      const { error } = await createClient().auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`,
        },
      });
      if (error) {
        onError(mapAuthError(error, "Google sign-in is unavailable right now. Use email instead."));
        setBusy(false);
      }
    } catch {
      onError("Google sign-in is unavailable right now. Use email instead.");
      setBusy(false);
    }
  }
  return (
    <div>
      <button type="button" disabled={busy} onClick={signInWithGoogle} className={secondaryButtonClass}>
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.2 3.7-8.8z" />
          <path fill="#34A853" d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.3C3.3 21.3 7.3 24 12 24z" />
          <path fill="#FBBC05" d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.7C.5 8.3 0 10.1 0 12s.5 3.7 1.3 5.3l3.9-2.9z" />
          <path fill="#EA4335" d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.7l3.9 2.9c.9-2.8 3.6-4.9 6.8-4.9z" />
        </svg>
        {busy ? "Opening Google…" : "Continue with Google"}
      </button>
      <p className="mt-2 text-center text-[12px] leading-[18px] text-fg-muted">
        Signing in doesn’t give Aevia access to your calendar.
      </p>
      <div className="my-5 flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-[var(--border-strong)]" />
        <span className="text-[12px] leading-[18px] text-fg-muted">or use email</span>
        <span className="h-px flex-1 bg-[var(--border-strong)]" />
      </div>
    </div>
  );
}

export function NotConfigured() {
  return (
    <p role="alert" className="rounded-[10px] border border-[var(--danger)]/40 bg-[var(--danger)]/10 px-3.5 py-3 text-[14px] leading-5 text-[var(--danger)]">
      Aevia authentication is not configured yet.
    </p>
  );
}
