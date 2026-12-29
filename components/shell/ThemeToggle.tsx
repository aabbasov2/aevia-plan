"use client";

import { useTheme } from "next-themes";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { cn } from "@/lib/cn";
import { IconSwap } from "@/components/ui/transitions";
import { RailPill } from "./RailPill";

export function ThemeToggle({ compact = false, rail = false }: { compact?: boolean; rail?: boolean }) {
  const { resolvedTheme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const isDark = mounted ? resolvedTheme === "dark" : true;

  const icon = <IconSwap swapKey={isDark ? "moon" : "sun"}>{isDark ? <Moon size={rail ? 19 : 14} /> : <Sun size={rail ? 19 : 14} />}</IconSwap>;
  if (rail) {
    return (
      <button type="button" onClick={() => setTheme(isDark ? "light" : "dark")} className="rail-pill text-fg-muted" aria-label="Toggle theme">
        <RailPill label="Theme">{icon}</RailPill>
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className={cn(
        "flex items-center gap-2 text-fg-muted hover:text-fg transition-colors",
        compact ? "text-xs" : "text-[13px]"
      )}
      aria-label="Toggle theme"
    >
      {icon}
      {!compact && <span>{isDark ? "Dark" : "Light"}</span>}
    </button>
  );
}
