import { AeviaArc } from "./AeviaArc";

type Size = "sm" | "md" | "lg" | "xl";
const SIZES: Record<Size, { arc: number; type: string; sub: string }> = {
  sm: { arc: 18, type: "text-[13px]", sub: "text-[8px]" },
  md: { arc: 22, type: "text-[15px]", sub: "text-[9px]" },
  lg: { arc: 28, type: "text-[16px]", sub: "text-[10px]" },
  xl: { arc: 56, type: "text-[16px]", sub: "text-[10px]" },
};

export function AeviaWordmark({ size = "sm", state = "idle", stacked = false }: {
  size?: Size;
  state?: "idle" | "thinking" | "finished" | "error";
  stacked?: boolean;
}) {
  const s = SIZES[size];
  return (
    <div role="img" aria-label="Aevia Plan" className={stacked ? "flex flex-col items-center gap-4" : "flex items-center gap-2.5"}>
      <AeviaArc size={s.arc} state={state} />
      <div aria-hidden="true" className={`flex flex-col leading-none ${stacked ? "items-center" : ""}`}>
        <span className={`wordmark ${s.type} text-fg`}>ΛE<span className="text-gold">V</span>IΛ</span>
        <span className={`wordmark ${s.sub} mt-1 text-fg-subtle`} style={{ letterSpacing: "0.32em" }}>PLAN</span>
      </div>
    </div>
  );
}
