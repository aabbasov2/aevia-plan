"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  CAPACITY_PRESETS,
  DAY_NAMES,
  DAY_SHORT_NAMES,
  checkCapacity,
  cloneCapacityInput,
  formatMinutes,
  minutesToTimeString,
  parseTimeString,
  type CapacityInput,
  type CapacityPreset,
  type CapacityWarning,
  type DayCapacity,
  type TimeBlock,
} from "@/lib/capacity-checker";

type PresetSelection = CapacityPreset["id"] | "custom";

const DAILY_FIELDS: {
  key:
    | "commuteMinutesOneWay"
    | "mealsMinutesPerDay"
    | "essentialsMinutesPerDay"
    | "bufferMinutesPerDay"
    | "minStudyBlockMinutes"
    | "maxStudyMinutesPerDay";
  label: string;
  hint: string;
  max: number;
}[] = [
  { key: "commuteMinutesOneWay", label: "Commute, one way", hint: "Round trip on shift/class days", max: 180 },
  { key: "mealsMinutesPerDay", label: "Meals per day", hint: "Cooking and eating, all meals", max: 300 },
  { key: "essentialsMinutesPerDay", label: "Essentials per day", hint: "Shower, chores, admin, getting ready", max: 300 },
  { key: "bufferMinutesPerDay", label: "Protected buffer", hint: "Unplanned slack, kept free on purpose", max: 300 },
  { key: "minStudyBlockMinutes", label: "Shortest useful study block", hint: "Smaller gaps don't count", max: 180 },
  { key: "maxStudyMinutesPerDay", label: "Max study per day", hint: "Fatigue cap, even on a free day", max: 720 },
];

function firstBlock(input: CapacityInput, kind: "shift" | "classes", fallback: TimeBlock): TimeBlock {
  for (const day of input.days) {
    const block = day[kind];
    if (block) return { ...block };
  }
  return fallback;
}

function warningLines(warnings: CapacityWarning[]): string[] {
  const lines: string[] = [];
  const byCode = (code: CapacityWarning["code"]) => warnings.filter((w) => w.code === code);
  const dayList = (list: CapacityWarning[]) =>
    list.map((w) => `${DAY_SHORT_NAMES[w.day ?? 0]} ${formatMinutes(w.minutes)}`).join(", ");

  const shortSleep = byCode("short-sleep");
  if (shortSleep.length > 0) lines.push(`Sleep under 7h: ${dayList(shortSleep)}. The plan only works by borrowing from sleep.`);
  const conflict = byCode("sleep-conflict");
  if (conflict.length > 0) lines.push(`Shift, class or commute runs into your sleep window: ${dayList(conflict)}. Wake earlier or move the block.`);
  const overcommitted = byCode("overcommitted");
  if (overcommitted.length > 0) lines.push(`Already overfull before any assignment work: ${dayList(overcommitted)} over. Something fixed has to move.`);
  const doubleBooked = byCode("double-booked");
  if (doubleBooked.length > 0) lines.push(`Shift and classes overlap: ${dayList(doubleBooked)}. Counted once, but you can't be in two places.`);
  const longAwake = byCode("long-awake");
  if (longAwake.length > 0) lines.push(`Awake over 18h: ${dayList(longAwake)}. That is not a sustainable study day.`);
  if (byCode("no-available-days").length > 0) lines.push("The deadline is before the start day, so nothing can be placed.");
  return lines;
}

function dayBreakdown(day: DayCapacity): string {
  const parts = [`sleep ${formatMinutes(day.sleepMinutes)}`];
  if (day.shiftMinutes > 0) parts.push(`shift ${formatMinutes(day.shiftMinutes)}`);
  if (day.classMinutes > 0) parts.push(`classes ${formatMinutes(day.classMinutes)}`);
  if (day.commuteMinutes > 0) parts.push(`commute ${formatMinutes(day.commuteMinutes)}`);
  parts.push(`meals + essentials + buffer ${formatMinutes(day.mealsMinutes + day.essentialsMinutes + day.bufferMinutes)}`);
  parts.push(day.freeMinutes >= 0 ? `free ${formatMinutes(day.freeMinutes)}` : `over by ${formatMinutes(-day.freeMinutes)}`);
  return parts.join(" · ");
}

export function CapacityChecker() {
  const [input, setInput] = useState<CapacityInput>(() => cloneCapacityInput(CAPACITY_PRESETS[0].input));
  const [preset, setPreset] = useState<PresetSelection>(CAPACITY_PRESETS[0].id);
  const [shiftBlock, setShiftBlock] = useState<TimeBlock>(() =>
    firstBlock(CAPACITY_PRESETS[0].input, "shift", { startMinutes: 9 * 60, endMinutes: 17 * 60 }),
  );
  const [classBlock, setClassBlock] = useState<TimeBlock>(() =>
    firstBlock(CAPACITY_PRESETS[0].input, "classes", { startMinutes: 18 * 60 + 30, endMinutes: 21 * 60 }),
  );

  const result = useMemo(() => checkCapacity(input), [input]);
  const warnings = useMemo(() => warningLines(result.warnings), [result]);
  const maxUsable = Math.max(60, ...result.days.map((d) => d.usableStudyMinutes));

  function edit(next: CapacityInput) {
    setInput(next);
    setPreset("custom");
  }

  function applyPreset(next: CapacityPreset) {
    const cloned = cloneCapacityInput(next.input);
    setInput(cloned);
    setPreset(next.id);
    setShiftBlock(firstBlock(cloned, "shift", shiftBlock));
    setClassBlock(firstBlock(cloned, "classes", classBlock));
  }

  function updateDay(index: number, patch: Partial<CapacityInput["days"][number]>) {
    edit({
      ...input,
      days: input.days.map((day, i) => (i === index ? { ...day, ...patch } : day)),
    });
  }

  function updateBlockTemplate(kind: "shift" | "classes", block: TimeBlock) {
    if (kind === "shift") setShiftBlock(block);
    else setClassBlock(block);
    edit({
      ...input,
      days: input.days.map((day) => (day[kind] ? { ...day, [kind]: { ...block } } : day)),
    });
  }

  function copyMondaySleepToWeekdays() {
    const monday = input.days[0];
    edit({
      ...input,
      days: input.days.map((day, i) =>
        i >= 1 && i <= 4
          ? { ...day, wakeMinutes: monday.wakeMinutes, sleepMinutes: monday.sleepMinutes }
          : day,
      ),
    });
  }

  const deadlineName = DAY_NAMES[input.deadlineDay];
  const verdictTitle =
    result.verdict === "overflow"
      ? `It doesn't fit — ${formatMinutes(result.overflowMinutes)} has nowhere to go.`
      : result.verdict === "tight"
        ? `It fits, barely — ${formatMinutes(result.headroomMinutes)} of slack.`
        : `It fits, with ${formatMinutes(result.headroomMinutes)} to spare.`;

  const timeInputClass = "input h-9 min-w-0 px-2 text-[13px]";

  return (
    <div className="mt-10">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Presets">
        {CAPACITY_PRESETS.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={preset === option.id}
            onClick={() => applyPreset(option)}
            className={`btn h-10 px-4 ${preset === option.id ? "btn-gold" : ""}`}
          >
            {option.label}
          </button>
        ))}
        {preset === "custom" && <span className="chip self-center">Custom — edited by you</span>}
      </div>
      <p className="mt-3 text-[13px] leading-6 text-fg-muted">
        {preset === "custom"
          ? "Your own week. Every day is checked against its own wake/sleep window, shifts and classes — not a weekly average."
          : CAPACITY_PRESETS.find((option) => option.id === preset)?.description}
      </p>

      <div className="mt-6 grid items-start gap-8 lg:grid-cols-[1.05fr_0.95fr]">
        <div className="grid gap-8">
          <section className="card-raised p-4 sm:p-6" aria-labelledby="capacity-week-heading">
            <h2 id="capacity-week-heading" className="text-[16px] font-medium text-fg">
              Your week, day by day
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <fieldset>
                <legend className="text-[13px] text-fg-muted">Shift times (ticked days)</legend>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="time"
                    aria-label="Shift starts"
                    className={timeInputClass}
                    value={minutesToTimeString(shiftBlock.startMinutes)}
                    onChange={(e) => {
                      const value = parseTimeString(e.target.value);
                      if (value !== null) updateBlockTemplate("shift", { ...shiftBlock, startMinutes: value });
                    }}
                  />
                  <span className="text-fg-muted">to</span>
                  <input
                    type="time"
                    aria-label="Shift ends"
                    className={timeInputClass}
                    value={minutesToTimeString(shiftBlock.endMinutes)}
                    onChange={(e) => {
                      const value = parseTimeString(e.target.value);
                      if (value !== null) updateBlockTemplate("shift", { ...shiftBlock, endMinutes: value });
                    }}
                  />
                </div>
              </fieldset>
              <fieldset>
                <legend className="text-[13px] text-fg-muted">Class times (ticked days)</legend>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="time"
                    aria-label="Classes start"
                    className={timeInputClass}
                    value={minutesToTimeString(classBlock.startMinutes)}
                    onChange={(e) => {
                      const value = parseTimeString(e.target.value);
                      if (value !== null) updateBlockTemplate("classes", { ...classBlock, startMinutes: value });
                    }}
                  />
                  <span className="text-fg-muted">to</span>
                  <input
                    type="time"
                    aria-label="Classes end"
                    className={timeInputClass}
                    value={minutesToTimeString(classBlock.endMinutes)}
                    onChange={(e) => {
                      const value = parseTimeString(e.target.value);
                      if (value !== null) updateBlockTemplate("classes", { ...classBlock, endMinutes: value });
                    }}
                  />
                </div>
              </fieldset>
            </div>
            <p className="mt-3 text-[12px] leading-5 text-fg-muted">
              End earlier than start means it runs past midnight — night shifts and late sleep included.
            </p>

            <div className="mt-4 grid grid-cols-[2.2rem_1fr_1fr_2.2rem_2.2rem] items-center gap-1.5 sm:grid-cols-[2.6rem_1fr_1fr_3.4rem_3.4rem] sm:gap-2 text-[12px] text-fg-muted">
              <span>Day</span>
              <span>Wake</span>
              <span>Sleep</span>
              <span className="text-center">Shift</span>
              <span className="text-center">Class</span>
            </div>
            {input.days.map((day, index) => (
              <div
                key={DAY_NAMES[index]}
                className="grid grid-cols-[2.2rem_1fr_1fr_2.2rem_2.2rem] items-center gap-1.5 sm:grid-cols-[2.6rem_1fr_1fr_3.4rem_3.4rem] sm:gap-2 border-b border-[var(--border)] py-2 last:border-0"
              >
                <span className="text-[14px] text-fg">{DAY_SHORT_NAMES[index]}</span>
                <input
                  type="time"
                  aria-label={`${DAY_NAMES[index]} wake time`}
                  className={timeInputClass}
                  value={minutesToTimeString(day.wakeMinutes)}
                  onChange={(e) => {
                    const value = parseTimeString(e.target.value);
                    if (value !== null) updateDay(index, { wakeMinutes: value });
                  }}
                />
                <input
                  type="time"
                  aria-label={`${DAY_NAMES[index]} sleep time`}
                  className={timeInputClass}
                  value={minutesToTimeString(day.sleepMinutes)}
                  onChange={(e) => {
                    const value = parseTimeString(e.target.value);
                    if (value !== null) updateDay(index, { sleepMinutes: value });
                  }}
                />
                <label className="flex justify-center">
                  <span className="sr-only">{DAY_NAMES[index]} has a shift</span>
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--gold)]"
                    checked={day.shift !== null}
                    onChange={(e) => updateDay(index, { shift: e.target.checked ? { ...shiftBlock } : null })}
                  />
                </label>
                <label className="flex justify-center">
                  <span className="sr-only">{DAY_NAMES[index]} has classes</span>
                  <input
                    type="checkbox"
                    className="h-5 w-5 accent-[var(--gold)]"
                    checked={day.classes !== null}
                    onChange={(e) => updateDay(index, { classes: e.target.checked ? { ...classBlock } : null })}
                  />
                </label>
              </div>
            ))}
            <button type="button" className="btn btn-ghost mt-3 h-9 px-2 text-[13px]" onClick={copyMondaySleepToWeekdays}>
              Copy Monday wake/sleep to Tue–Fri
            </button>
          </section>

          <section className="card-raised p-4 sm:p-6" aria-labelledby="capacity-life-heading">
            <h2 id="capacity-life-heading" className="text-[16px] font-medium text-fg">
              Commute, meals and the rest of life
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {DAILY_FIELDS.map((field) => (
                <label key={field.key} className="block">
                  <span className="flex items-baseline justify-between gap-2 text-[13px] text-fg">
                    {field.label}
                    <span className="text-gold">{formatMinutes(input[field.key])}</span>
                  </span>
                  <span className="mt-1 flex items-center gap-2">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={field.max}
                      step={5}
                      aria-label={`${field.label} in minutes`}
                      className="input h-9 px-2 text-[13px]"
                      value={input[field.key]}
                      onChange={(e) => {
                        const value = Number(e.target.value);
                        if (Number.isFinite(value)) {
                          edit({ ...input, [field.key]: Math.min(field.max, Math.max(0, Math.round(value))) });
                        }
                      }}
                    />
                    <span className="text-[12px] text-fg-muted">min</span>
                  </span>
                  <span className="mt-1 block text-[12px] leading-5 text-fg-muted">{field.hint}</span>
                </label>
              ))}
            </div>
          </section>

          <section className="card-raised p-4 sm:p-6" aria-labelledby="capacity-assignment-heading">
            <h2 id="capacity-assignment-heading" className="text-[16px] font-medium text-fg">
              The assignment
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <label className="block">
                <span className="text-[13px] text-fg">Hours needed</span>
                <input
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={80}
                  step={0.5}
                  aria-label="Assignment hours needed"
                  className="input mt-2 h-9 px-2 text-[13px]"
                  value={input.assignmentMinutes / 60}
                  onChange={(e) => {
                    const value = Number(e.target.value);
                    if (Number.isFinite(value)) {
                      edit({ ...input, assignmentMinutes: Math.round(Math.min(80, Math.max(0, value)) * 60) });
                    }
                  }}
                />
              </label>
              <label className="block">
                <span className="text-[13px] text-fg">Start from</span>
                <select
                  aria-label="Start day"
                  className="input mt-2 h-9 px-2 text-[13px]"
                  value={input.startDay}
                  onChange={(e) => {
                    const startDay = Number(e.target.value);
                    edit({ ...input, startDay, deadlineDay: Math.max(startDay, input.deadlineDay) });
                  }}
                >
                  {DAY_NAMES.map((name, index) => (
                    <option key={name} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="text-[13px] text-fg">Due end of</span>
                <select
                  aria-label="Deadline day"
                  className="input mt-2 h-9 px-2 text-[13px]"
                  value={input.deadlineDay}
                  onChange={(e) => {
                    const deadlineDay = Number(e.target.value);
                    edit({ ...input, deadlineDay, startDay: Math.min(deadlineDay, input.startDay) });
                  }}
                >
                  {DAY_NAMES.map((name, index) => (
                    <option key={name} value={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </section>
        </div>

        <section className="card-raised p-4 sm:p-6 lg:sticky lg:top-6" aria-live="polite" aria-labelledby="capacity-result-heading">
          <p className="text-[13px] text-fg-muted">
            {formatMinutes(result.assignmentMinutes)} due {deadlineName} · {result.availableDays}{" "}
            {result.availableDays === 1 ? "day" : "days"} to work on it
          </p>
          <h2
            id="capacity-result-heading"
            className={`mt-2 text-[26px] font-medium leading-tight ${result.verdict === "overflow" ? "text-[var(--danger)]" : "text-gold"}`}
          >
            {verdictTitle}
          </h2>
          <div className="mt-4 grid grid-cols-3 gap-3 text-center">
            <div className="rounded-md border border-[var(--border)] p-3">
              <p className="text-[20px] font-medium text-fg">{formatMinutes(result.placedMinutes)}</p>
              <p className="mt-1 text-[12px] text-fg-muted">Placed</p>
            </div>
            <div className="rounded-md border border-[var(--border)] p-3">
              <p className={`text-[20px] font-medium ${result.overflowMinutes > 0 ? "text-[var(--danger)]" : "text-fg"}`}>
                {formatMinutes(result.overflowMinutes)}
              </p>
              <p className="mt-1 text-[12px] text-fg-muted">Overflow</p>
            </div>
            <div className="rounded-md border border-[var(--border)] p-3">
              <p className="text-[20px] font-medium text-fg">{formatMinutes(result.capacityMinutes)}</p>
              <p className="mt-1 text-[12px] text-fg-muted">Usable capacity</p>
            </div>
          </div>

          <div className="mt-6 grid gap-4">
            {result.days.map((day) => (
              <div key={day.day} className={day.available ? "" : "opacity-55"}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                  <span className="font-medium text-fg">{DAY_SHORT_NAMES[day.day]}</span>
                  <span className="text-fg-muted">
                    {day.available ? (
                      <>
                        <strong className="font-medium text-gold">{formatMinutes(day.placedMinutes)} placed</strong>
                        {" of "}
                        {formatMinutes(day.usableStudyMinutes)} usable
                        {day.headroomMinutes > 0 && <> · {formatMinutes(day.headroomMinutes)} headroom</>}
                        {result.assignmentMinutes > 0 && day.remainingAfterDayMinutes > 0 && (
                          <> · {formatMinutes(day.remainingAfterDayMinutes)} still to place after</>
                        )}
                      </>
                    ) : (
                      <>
                        {formatMinutes(day.usableStudyMinutes)} usable ·{" "}
                        {day.day < input.startDay ? "before start" : "after deadline"}
                      </>
                    )}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="mt-2 flex h-3 overflow-hidden rounded-full border border-[var(--border)] bg-[var(--surface)]"
                >
                  <div
                    className="h-full bg-[var(--gold)]"
                    style={{ width: `${(day.placedMinutes / maxUsable) * 100}%` }}
                  />
                  <div
                    className="h-full bg-[var(--gold-soft)]"
                    style={{ width: `${(Math.max(0, day.usableStudyMinutes - day.placedMinutes) / maxUsable) * 100}%` }}
                  />
                </div>
                <p className="mt-1 text-[12px] leading-5 text-fg-muted">{dayBreakdown(day)}</p>
              </div>
            ))}
          </div>

          {result.overflowMinutes > 0 && (
            <div className="mt-6 border-t border-[var(--border)] pt-4">
              <h3 className="text-[14px] font-medium text-fg">Ways to close the gap</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-6 text-fg-muted">
                <li>
                  Find {formatMinutes(result.extraMinutesPerDayNeeded)} more study time on each of the{" "}
                  {result.availableDays} available days — earlier wake-up, shorter buffer, or a dropped shift.
                </li>
                <li>
                  {result.earliestFittingDeadlineDay !== null
                    ? `Move the deadline to ${DAY_NAMES[result.earliestFittingDeadlineDay]} and it fits at this pace.`
                    : "Even Sunday isn't enough at this pace — the scope, a shift, or the start date has to change."}
                </li>
                <li>Cut the assignment to {formatMinutes(result.placedMinutes)} of core work and park the rest.</li>
              </ul>
            </div>
          )}

          {warnings.length > 0 && (
            <div className="mt-6 border-t border-[var(--border)] pt-4">
              <h3 className="text-[14px] font-medium text-fg">Reality checks</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[13px] leading-6 text-fg-muted">
                {warnings.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-6 text-[12px] leading-5 text-fg-muted">
            How this counts: one round-trip commute on shift/class days (chained if both), meals, essentials and
            buffer fill the smallest free gaps first, gaps under your minimum study block don&apos;t count, and no
            day counts more than your max study cap. Aevia Plan turns this into an actual day-by-day plan around
            your shifts and deadlines.
          </p>
          <Link href="/signup" className="btn btn-gold mt-5 h-11 px-4">
            Plan my week free
          </Link>
        </section>
      </div>
    </div>
  );
}
