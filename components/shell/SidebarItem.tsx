"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import type { ReactNode } from "react";
import { RailPill } from "./RailPill";

type Props = {
  href: string;
  icon: ReactNode;
  label: string;
  mobile?: boolean;
  rail?: boolean;
  /** Override active state (e.g. Plan covers /plan, /tasks and /calendar). */
  active?: boolean;
};

export function SidebarItem({ href, icon, label, mobile = false, rail = false, active: activeOverride }: Props) {
  const pathname = usePathname();
  const active = activeOverride ?? (pathname === href || (href !== "/" && pathname?.startsWith(href)));
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn(
        "group relative flex items-center rounded-md transition-colors",
        mobile
          ? "min-h-[54px] flex-1 flex-col justify-center gap-[3px] px-0.5 text-[10.5px]"
          : rail
            ? "rail-pill"
            : "gap-3 px-3 py-2 text-[13px]",
        mobile
          ? active
            ? "font-semibold text-gold"
            : "font-medium text-fg-muted hover:text-fg"
          : rail
            ? active
              ? "text-fg"
              : "text-fg-muted"
            : active
              ? "font-semibold text-gold"
              : "text-fg-muted hover:text-fg hover:bg-[var(--surface-2)]"
      )}
    >
      {/* Mobile shows no per-item marker: the dock renders one shared
          sliding gold rule (see Sidebar.tsx .mobile-dock-rule). */}
      {active && !mobile && (
        <span
          className={cn(
            "absolute rounded-full bg-gold",
            rail
              ? "left-[-17px] top-1/2 h-4 w-[2px] -translate-y-1/2"
              : "left-0 top-1/2 h-4 w-[2px] -translate-y-1/2"
          )}
        />
      )}
      {rail ? (
        <RailPill label={label} active={active}>
          <span className={cn("flex h-5 w-5 items-center justify-center", active ? "text-gold" : "")}>{icon}</span>
        </RailPill>
      ) : (
        <>
          <span className={cn("flex items-center justify-center", mobile ? "h-[21px] w-[21px]" : "h-4 w-4", active ? "text-gold" : "")}>{icon}</span>
          <span className={mobile ? "whitespace-nowrap" : undefined}>{label}</span>
        </>
      )}
    </Link>
  );
}
