"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";
import type { ReactNode } from "react";

type Props = {
  href: string;
  icon: ReactNode;
  label: string;
  mobile?: boolean;
  rail?: boolean;
};

export function SidebarItem({ href, icon, label, mobile = false, rail = false }: Props) {
  const pathname = usePathname();
  const active = pathname === href || (href !== "/" && pathname?.startsWith(href));
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className={cn(
        "group relative flex items-center rounded-md transition-colors",
        mobile
          ? "min-h-[44px] flex-col justify-center gap-1 px-0.5 py-2 text-[10px]"
          : rail
            ? "h-11 w-11 justify-center rounded-xl"
            : "gap-3 px-3 py-2 text-[13px]",
        active
          ? "bg-[var(--gold-soft)] text-fg"
          : "text-fg-muted hover:text-fg hover:bg-[var(--surface-2)]"
      )}
    >
      {active && (
        <span
          className={cn(
            "absolute rounded-full bg-gold",
            mobile
              ? "bottom-0 left-1/2 h-[2px] w-5 -translate-x-1/2"
              : rail
                ? "left-[-17px] top-1/2 h-4 w-[2px] -translate-y-1/2"
                : "left-0 top-1/2 h-4 w-[2px] -translate-y-1/2"
          )}
        />
      )}
      <span className={cn("flex items-center justify-center", rail ? "h-5 w-5" : "h-4 w-4", active ? "text-gold" : "")}>
        {icon}
      </span>
      {rail ? <span className="sr-only">{label}</span> : <span className={mobile ? "whitespace-nowrap" : undefined}>{label}</span>}
    </Link>
  );
}
