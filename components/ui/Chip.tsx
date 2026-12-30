"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * Selectable chip (inventory §9.2 / item 22): selection was colour-only.
 * aria-pressed exposes the selected state to assistive tech; type=button
 * keeps it from ever submitting a surrounding form.
 */
export function Chip({
  selected,
  className,
  children,
  ...props
}: {
  selected: boolean;
  children: ReactNode;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-pressed" | "type">) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(
        "chip cursor-pointer",
        selected
          ? "border-[var(--gold)] bg-[var(--gold-soft)] text-fg"
          : "hover:text-fg",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * Form field group (inventory §9.2 / item 22): the old Field wrapped chip
 * groups in a label element, so clicking the "Duration" caption silently
 * activated the first chip (30m) — a silent-change bug. fieldset/legend
 * groups single inputs and chip groups alike, and clicking the legend
 * activates nothing.
 */
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="aevia-field block min-w-0 border-0 p-0">
      <legend className="mb-1.5 wordmark text-[10px] text-fg-muted">
        {label}
      </legend>
      {children}
    </fieldset>
  );
}
