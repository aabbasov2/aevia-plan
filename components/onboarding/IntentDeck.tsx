"use client";

// Onboarding intent cards (preview 3, approved 2026-12-29): distinct SVG
// scenes per week shape, 3D tilt/lift, selected lifts with gold check while
// others recede. Inline SVG only, zero images; reduced motion via globals.css.

export type WeekIntent = "work-study" | "study-first" | "life-full";

export const WEEK_INTENTS: Array<{
  id: WeekIntent; name: string; blurb: string; meta: string; aside: string; result: string;
}> = [
  { id: "work-study", name: "Work and study", blurb: "Shifts, lectures, deadlines, and the gaps between them.", meta: "Capacity protects evenings", aside: "2 fixed anchors", result: "Your plan starts with fixed work, then places study in real gaps. Evenings stay yours." },
  { id: "study-first", name: "Study first", blurb: "Classes and assignments lead. Work fits around them.", meta: "Deadline-led planning", aside: "Due dates lead", result: "Your plan works backward from due dates and class times, so nothing lands the night before." },
  { id: "life-full", name: "Life is full", blurb: "Work, family, health, and projects all need room.", meta: "Recovery stays visible", aside: "Rest first", result: "Your plan protects rest and family first, then fits the rest honestly around them." },
];

function GoldDefs({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`ob-gold-${id}`} x1="0" y1="1" x2="1" y2="0">
        <stop offset="0" stopColor="#7A5A22" /><stop offset=".55" stopColor="#D8B26A" /><stop offset="1" stopColor="#EFD9A8" />
      </linearGradient>
      <linearGradient id={`ob-paper-${id}`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f2ead8" /><stop offset="1" stopColor="#ddd0b2" />
      </linearGradient>
    </defs>
  );
}

function Scene({ id }: { id: WeekIntent }) {
  if (id === "work-study") return (
    <svg viewBox="0 0 220 196" aria-hidden="true"><GoldDefs id={id} />
      <rect x="34" y="52" width="118" height="118" rx="14" fill="#171512" stroke="#4a4033" />
      <rect x="34" y="52" width="118" height="26" rx="13" fill={`url(#ob-gold-${id})`} />
      <rect x="48" y="90" width="38" height="20" rx="6" fill="#d8b26a" /><rect x="94" y="90" width="44" height="20" rx="6" fill="#3d372d" />
      <rect x="48" y="118" width="56" height="20" rx="6" fill="#3d372d" /><rect x="112" y="118" width="26" height="20" rx="6" fill="#8a6c34" />
      <rect x="48" y="146" width="30" height="14" rx="5" fill="#2c2822" /><rect x="86" y="146" width="52" height="14" rx="5" fill="#2c2822" />
      <g className="ob-float"><circle cx="168" cy="58" r="34" fill={`url(#ob-paper-${id})`} /><circle cx="168" cy="58" r="34" fill="none" stroke="#b98b48" strokeWidth="3" />
        <path d="M168 58 L168 38 M168 58 L182 66" stroke="#17130d" strokeWidth="5" strokeLinecap="round" /><circle cx="168" cy="58" r="4" fill="#17130d" /></g>
      <g className="ob-float2"><path d="M118 168 C134 156 152 156 166 166 L166 186 C152 176 134 176 118 186 Z" fill={`url(#ob-paper-${id})`} />
        <path d="M166 166 C180 156 196 156 206 164 L206 184 C196 176 180 176 166 186 Z" fill="#e6dbc2" />
        <path d="M166 166 L166 186" stroke="#b98b48" strokeWidth="3" /></g>
    </svg>
  );
  if (id === "study-first") return (
    <svg viewBox="0 0 220 196" aria-hidden="true"><GoldDefs id={id} />
      <rect x="52" y="150" width="116" height="24" rx="6" fill="#3d372d" /><rect x="60" y="126" width="100" height="24" rx="6" fill={`url(#ob-gold-${id})`} />
      <rect x="68" y="102" width="84" height="24" rx="6" fill="#57492e" /><rect x="76" y="78" width="68" height="24" rx="6" fill={`url(#ob-paper-${id})`} />
      <path d="M60 162h100M68 138h84M76 114h68M84 90h52" stroke="rgba(11,11,13,.35)" strokeWidth="3" strokeLinecap="round" />
      <g className="ob-float"><path d="M110 78 L110 22" stroke="#ede6d6" strokeWidth="5" strokeLinecap="round" />
        <path d="M110 22 L152 33 L110 46 Z" fill={`url(#ob-gold-${id})`} /></g>
      <g className="ob-float2"><rect x="160" y="118" width="34" height="56" rx="8" fill="#171512" stroke="#4a4033" />
        <path d="M168 134h18M168 146h18M168 158h11" stroke="#d8b26a" strokeWidth="4" strokeLinecap="round" /></g>
      <path d="M30 174h160" stroke="#4a4033" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
  return (
    <svg viewBox="0 0 220 196" aria-hidden="true"><GoldDefs id={id} />
      <path d="M24 150 C60 84 160 84 196 150" fill="none" stroke={`url(#ob-gold-${id})`} strokeWidth="7" strokeLinecap="round" />
      <g className="ob-float"><circle cx="110" cy="52" r="24" fill={`url(#ob-gold-${id})`} />
        <path d="M110 14v10M74 30l7 7M146 30l-7 7" stroke="#d8b26a" strokeWidth="5" strokeLinecap="round" /></g>
      <path d="M66 150 L66 108 L110 76 L154 108 L154 150 Z" fill={`url(#ob-paper-${id})`} />
      <path d="M56 112 L110 70 L164 112" fill="none" stroke="#b98b48" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M110 138 c-14-10-20-17-20-25 0-6 5-10 10-10 4 0 8 2 10 6 2-4 6-6 10-6 5 0 10 4 10 10 0 8-6 15-20 25Z" fill="#c96b68" />
      <g className="ob-float2"><path d="M170 158 C170 138 184 126 202 124 C202 144 190 156 170 158Z" fill="#7d8c5c" />
        <path d="M172 156 C182 144 192 134 200 126" stroke="#4c5a38" strokeWidth="3" fill="none" /></g>
      <path d="M34 166h152" stroke="#4a4033" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function IntentDeck({ value, onChange }: { value: WeekIntent; onChange: (intent: WeekIntent) => void }) {
  return (
    <div className="ob-deck grid gap-4 md:grid-cols-3 md:gap-6" data-picked="true" role="group" aria-label="Choose your week shape">
      {WEEK_INTENTS.map((intent, index) => {
        const selected = intent.id === value;
        return (
          <button key={intent.id} type="button" aria-pressed={selected} data-pos={index} data-selected={selected}
            onClick={() => onChange(intent.id)} className="ob-card min-h-[360px] md:min-h-[440px]">
            <span aria-hidden="true" className="ob-check">
              <svg width="18" height="18" viewBox="0 0 24 24"><path d="M4 12.5 L10 18 L20 6" fill="none" stroke="#17130d" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </span>
            <span className="ob-scene h-[150px] md:h-[190px]"><Scene id={intent.id} /></span>
            <span className="mt-3 block text-[28px] font-medium leading-tight tracking-[-0.02em]">{intent.name}</span>
            <span className="mt-2 block text-[15.5px] leading-relaxed text-[#b7ad9c]">{intent.blurb}</span>
            <span className="mt-auto flex items-center justify-between gap-3 pt-6">
              <span className="font-semibold text-[#d8b26a]">{intent.meta}</span>
              <span className="text-[13px] font-medium text-[#8f8676]">{intent.aside}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
