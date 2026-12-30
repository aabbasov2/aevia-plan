// No-account demo plan math for /trial. Mirrors the real planner's lunch
// rule (lib/planner.ts findLunchStart, via store ensureLunchEvents): lunch is a protected
// break that never overlaps a busy block, with a buffer either side.
// The demo previously placed lunch at 13:00 inside a shift ending 15:00
// while claiming lunch and buffer were protected (overnight QA P0 #5).

export const TRIAL_DEMO_BUFFER_MINUTES = 15;
export const TRIAL_DEMO_SESSION_MINUTES = 90;
const LUNCH_WINDOW_START_MINUTES = 11 * 60 + 30; // 11:30, as in the planner
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"] as const;

export type TrialDemoDay = {
  day: (typeof DAYS)[number];
  shiftEndMinutes: number;
  lunchStartMinutes: number;
  lunchMinutes: number;
  taskStartMinutes: number;
  blockMinutes: number;
};

export type TrialDemoPlan = {
  days: TrialDemoDay[];
  totalMinutes: number;
  leftoverMinutes: number;
  sessionMinutes: number;
};

function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

export function formatDemoMinutes(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function buildTrialDemoPlan(input: {
  hours: number;
  shiftEndHour: number;
  lunchMinutes: number;
}): TrialDemoPlan {
  const totalMinutes = Math.round(clamp(input.hours, 1, 40, 5) * 60);
  const shiftEndMinutes = Math.round(clamp(input.shiftEndHour, 8, 20, 15) * 60);
  const lunchMinutes = Math.round(clamp(input.lunchMinutes, 15, 90, 45));
  const buffer = TRIAL_DEMO_BUFFER_MINUTES;

  // Lunch starts after the shift (plus buffer), never inside it. A shift
  // ending before the lunch window keeps lunch at the window start.
  const lunchStartMinutes = Math.max(LUNCH_WINDOW_START_MINUTES, shiftEndMinutes + buffer);
  const lunchEndMinutes = lunchStartMinutes + lunchMinutes;

  let left = totalMinutes;
  const days: TrialDemoDay[] = [];
  for (const day of DAYS) {
    if (left <= 0) break;
    const blockMinutes = Math.min(TRIAL_DEMO_SESSION_MINUTES, left);
    // Work can start right after the shift, but a block that would run
    // into lunch moves to after lunch instead of eating into it.
    let taskStartMinutes = shiftEndMinutes + buffer;
    if (taskStartMinutes < lunchEndMinutes && taskStartMinutes + blockMinutes > lunchStartMinutes - buffer) {
      taskStartMinutes = lunchEndMinutes + buffer;
    }
    days.push({ day, shiftEndMinutes, lunchStartMinutes, lunchMinutes, taskStartMinutes, blockMinutes });
    left -= blockMinutes;
  }

  return {
    days,
    totalMinutes,
    leftoverMinutes: left,
    sessionMinutes: Math.min(TRIAL_DEMO_SESSION_MINUTES, totalMinutes),
  };
}
