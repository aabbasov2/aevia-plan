"use client";

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { cn } from "@/lib/cn";

type Props = {
  /** Width in px; height follows the mascot's 240:160 geometry. */
  size?: number;
  className?: string;
  /**
   * "standard" — gold #D0A747 for light surfaces.
   * "onDark" — light gold #E3C878 for charcoal surfaces.
   * "auto" (default) — follows the app theme: standard in light theme,
   * onDark otherwise (including the always-dark floating AI window scope,
   * where callers pass "onDark" explicitly).
   */
  variant?: "auto" | "standard" | "onDark";
  state?: "idle" | "thinking" | "finished" | "error";
};

// Arc mascot geometry from Maya's small-size variant
// (files/mascot/arc-mascot-40px.svg + arc-mascot-on-dark.svg): thickened
// stroke 24 and enlarged dot so it reads at ~40px and below. The two
// variants share geometry and differ only in gold.
const GOLD = { standard: "#D0A747", onDark: "#E3C878" } as const;

export function AeviaMascot({ size = 40, className, variant = "auto", state = "idle" }: Props) {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  // Default to the dark-surface variant before mount (same convention as
  // ThemeToggle) so SSR/first paint matches the default dark theme.
  const resolved = variant === "auto" ? (mounted && resolvedTheme === "light" ? "standard" : "onDark") : variant;
  const gold = GOLD[resolved];
  return (
    <svg
      width={size}
      height={Math.round((size * 160) / 240)}
      viewBox="0 0 240 160"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn("shrink-0", `arc-state-${state}`, className)}
    >
      <path d="M 34 128 A 86 86 0 0 1 206 128" stroke={gold} strokeWidth="24" strokeLinecap="round" />
      <circle cx="120" cy="112" r="15" fill={gold} />
    </svg>
  );
}
