"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

/**
 * Rail hover pill (approved mockup 2026-12-29): the 44px rail icon stretches
 * right into a labelled pill on hover / keyboard focus and shrinks back when
 * the cursor leaves. Purely visual — the root control keeps its aria-label,
 * and native `title` tooltips are dropped on rail controls so the label is
 * never shown twice. Styling lives in globals.css (.rail-pill*).
 */
export function RailPill({
  label,
  active = false,
  children,
}: {
  label: string;
  active?: boolean;
  children: ReactNode;
}) {
  const labelRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = labelRef.current;
    if (!el) return;
    const measure = () => setWidth(42 + el.scrollWidth + 18);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [label]);

  return (
    <>
      <span
        aria-hidden="true"
        className="rail-pill-bg"
        data-active={active || undefined}
        style={width ? ({ "--rail-pill-w": `${width}px` } as CSSProperties) : undefined}
      >
        <span ref={labelRef} className="rail-pill-label">
          {[...label].map((char, index) => (
            <span key={index} style={{ "--i": index } as CSSProperties}>
              {char === " " ? " " : char}
            </span>
          ))}
        </span>
      </span>
      <span aria-hidden="true" className="rail-pill-icon">
        {children}
      </span>
    </>
  );
}
