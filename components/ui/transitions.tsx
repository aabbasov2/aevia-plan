"use client";

// High-craft transitions (Aziz, 2026-12-29): ring-to-checkbox, text morph,
// odometer digits, icon swap, genie sheet close. All reduced-motion safe:
// CSS animations are disabled by the global media query in globals.css, and
// JS-timed effects check the preference before delaying anything.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

const EASE = [0.22, 1, 0.36, 1] as const;

export function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Loading ring closes into a checkbox and draws its own checkmark. */
export function RingCheckbox({ completed, size = 18 }: { completed: boolean; size?: number }) {
  return (
    <svg
      key={completed ? "done" : "open"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        className={completed ? "ring-close text-emerald-400" : "text-current opacity-70"}
        transform="rotate(-90 12 12)"
      />
      {completed && (
        <path
          d="M8 12.5 L11 15.5 L16.5 9"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="check-draw text-emerald-400"
        />
      )}
    </svg>
  );
}

/** Overlapping letters hold still; new letters slide and fade in (Sign in -> Signed in). */
export function MorphText({ text }: { text: string }) {
  const previous = useRef(text);
  const prev = previous.current;
  useEffect(() => {
    previous.current = text;
  }, [text]);
  let common = 0;
  while (common < Math.min(prev.length, text.length) && prev[common] === text[common]) common += 1;
  return (
    <span aria-label={text} role="text" className="inline-flex whitespace-pre">
      {text.split("").map((char, index) => (
        <span
          key={`${text}-${index}`}
          aria-hidden="true"
          className={index < common ? undefined : "morph-letter"}
          style={index < common ? undefined : { animationDelay: `${(index - common) * 22}ms` }}
        >
          {char}
        </span>
      ))}
    </span>
  );
}

/** Digits roll like an odometer; non-digits render plainly. */
export function Odometer({ value }: { value: string }) {
  const previous = useRef(value);
  const prev = previous.current;
  useEffect(() => { previous.current = value; }, [value]);
  return (
    <span aria-label={value} role="text" className="inline-flex tabular-nums">
      {value.split("").map((char, index) =>
        /\d/.test(char) ? (
          <span key={index} aria-hidden="true" className="odometer-digit">
            <span
              className="odometer-strip"
              style={{
                transform: `translateY(-${Number(char) * 1.12}em)`,
                transitionDelay: `${index * 45}ms`,
                transitionDuration: prev[index] === char ? "0ms" : undefined,
              }}
            >
              {Array.from({ length: 10 }, (_, digit) => (
                <span key={digit}>{digit}</span>
              ))}
            </span>
          </span>
        ) : (
          <span key={index} aria-hidden="true" className="whitespace-pre">
            {char}
          </span>
        ),
      )}
    </span>
  );
}

/** Icons blur into each other when swapping. */
export function IconSwap({ swapKey, children }: { swapKey: string; children: ReactNode }) {
  const reduceMotion = useReducedMotion();
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={swapKey}
          initial={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: -24, filter: "blur(2px)" }}
          animate={{ opacity: 1, scale: 1, rotate: 0, filter: "blur(0px)" }}
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.6, rotate: 24, filter: "blur(2px)" }}
          transition={{ duration: reduceMotion ? 0.01 : 0.16, ease: EASE }}
          className="inline-flex"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/**
 * Genie sheet close: panel shrinks and sucks toward the bottom of the
 * screen before unmounting. Reduced motion closes immediately.
 */
export function useGenieClose(open: boolean, onOpenChange: (value: boolean) => void) {
  const [closing, setClosing] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (open) setClosing(false);
    return () => window.clearTimeout(timer.current);
  }, [open ]);
  const close = useCallback(() => {
    if (prefersReducedMotion()) {
      onOpenChange(false);
      return;
    }
    setClosing(true);
    timer.current = window.setTimeout(() => onOpenChange(false), 250);
  }, [onOpenChange]);
  return { closing, close };
}
