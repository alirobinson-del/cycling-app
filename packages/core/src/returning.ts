// Return to training after illness, injury or pain. Clearing a health flag starts a graded return:
// easy riding only, then one controlled key session, then nearly normal weeks, with the length set
// by how long the rider was off. Volume is a share of the block's own recommended week, not of the
// rider's free time (a free diary isn't fitness). Graded return is standard coaching and clinical
// practice; the exact shares and lengths are design choices (weak evidence), set to be cautious.

import { addDays, daysBetween } from "./dates";
import type { SkeletonWeek } from "./skeleton";
import type { HealthFlag } from "./types";

export interface ReturnStage {
  /** Share of the block's recommended weekly hours. */
  share: number;
  /** Key sessions allowed in the stage's seven days. */
  keys: 0 | 1 | 2;
  /** Longest single ride, minutes. */
  longest: number;
}

export interface ReturnRamp {
  /** First day of the return: the day the flag was cleared, or earlier if the rider moved ahead. */
  from: string;
  /** Last day of the ramp. */
  until: string;
  daysOff: number;
  kind: HealthFlag["kind"];
  stages: ReturnStage[];
}

const STAGES: { minDaysOff: number; stages: ReturnStage[] }[] = [
  { minDaysOff: 28, stages: [{ share: 0.4, keys: 0, longest: 60 }, { share: 0.55, keys: 0, longest: 90 }, { share: 0.7, keys: 1, longest: 120 }, { share: 0.85, keys: 2, longest: 180 }] },
  { minDaysOff: 14, stages: [{ share: 0.5, keys: 0, longest: 75 }, { share: 0.7, keys: 1, longest: 120 }, { share: 0.85, keys: 2, longest: 180 }] },
  { minDaysOff: 7, stages: [{ share: 0.6, keys: 0, longest: 90 }, { share: 0.85, keys: 1, longest: 150 }] },
  { minDaysOff: 3, stages: [{ share: 0.7, keys: 0, longest: 120 }] },
];

export const activeFlag = (flags: HealthFlag[]): HealthFlag | undefined => flags.filter((f) => !f.clearedAt).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0];

/** The graded return in force on `today`, or null (still flagged, never off, or already finished). */
export function returnRamp(flags: HealthFlag[], today: string): ReturnRamp | null {
  if (activeFlag(flags)) return null;
  const cleared = flags.filter((f) => f.clearedAt && f.clearedAt <= today);
  const back = cleared.map((f) => f.clearedAt!).sort().at(-1);
  if (!back) return null;
  // Flags cleared together (ill, then in pain) count as one spell from the earliest.
  const spell = cleared.filter((f) => f.clearedAt === back).sort((a, b) => a.startedAt.localeCompare(b.startedAt))[0]!;
  const daysOff = daysBetween(spell.startedAt, back);
  const from = spell.rampFrom ?? back;
  const stages = STAGES.find((s) => daysOff >= s.minDaysOff)?.stages;
  if (!stages) return null;
  const until = addDays(from, stages.length * 7 - 1);
  return today > until ? null : { from, until, daysOff, kind: spell.kind, stages };
}

/** The stage a date falls in (index from 0), or null outside the ramp. */
export function stageOn(ramp: ReturnRamp | null, date: string): number | null {
  return ramp && date >= ramp.from && date <= ramp.until ? Math.floor(daysBetween(ramp.from, date) / 7) : null;
}

/** Riding minutes a stage allows: its share of a normal loading week in the block (never more than
 * the rider has time for). A scheduled easier week doesn't shrink it: the ramp is already lighter. */
export function stageMinutes(ramp: ReturnRamp, i: number, skeleton: SkeletonWeek[]): number {
  const hours = (w: SkeletonWeek) => Math.min(w.fullHours ?? w.targetHours, w.recommendedHours ?? w.targetHours);
  const end = addDays(ramp.until, 28);
  const loading = skeleton.filter((w) => w.start >= addDays(ramp.from, -6) && w.start <= end && ["base", "build", "specialty"].includes(w.type)).map(hours);
  const typical = loading.length ? [...loading].sort((a, b) => a - b)[Math.floor((loading.length - 1) / 2)]! : skeleton[0] ? hours(skeleton[0]) : 8;
  return Math.round(ramp.stages[i]!.share * typical * 60);
}

/** Where the block restarts: moved on by the whole weeks lost and the reduced weeks of the return,
 * so the rider picks up the phase they left instead of landing in weeks they never trained for.
 * Blocks with a race date stay put (the race doesn't move). Never starts after the current week. */
export function shiftedStart(start: string, flag: { startedAt: string }, cleared: string, eventDate?: string): string {
  if (eventDate) return start;
  const daysOff = daysBetween(flag.startedAt, cleared);
  const reduced = (STAGES.find((s) => daysOff >= s.minDaysOff)?.stages ?? []).filter((s) => s.share < 0.8).length;
  const weeksIn = Math.max(0, Math.floor(daysBetween(start, cleared) / 7));
  return addDays(start, 7 * Math.min(weeksIn, Math.floor(daysOff / 7) + reduced));
}

// ---------- After each week back: how did it go? ----------

export type ReturnAnswer = "easy" | "right" | "tough" | "hurt";
/** Days after a week of the return ends in which the rider is asked about it. */
const ASK_DAYS = 3;

/** The week of the return to ask about today, if any. `answered` holds the last days of the weeks
 * already answered; `since` is when the rider last moved ahead (weeks they skipped aren't asked about). */
export function returnCheckDue(flags: HealthFlag[], today: string, answered: string[], since?: string | null): { ramp: ReturnRamp; stage: number; end: string } | null {
  if (activeFlag(flags)) return null;
  const ramp = returnRamp(flags, today) ?? returnRamp(flags, addDays(today, -ASK_DAYS));
  if (!ramp) return null;
  for (let i = ramp.stages.length - 1; i >= 0; i--) {
    const end = addDays(ramp.from, i * 7 + 6);
    if (today <= end || today > addDays(end, ASK_DAYS)) continue;
    const back = flags.map((f) => f.clearedAt ?? "").sort().at(-1)!;
    return answered.includes(end) || end < addDays(back, 3) || (since && end < addDays(since, 3)) ? null : { ramp, stage: i, end };
  }
  return null;
}

/** Where the return counts from after the answer: the same week again, or the one before it. Null
 * when it just carries on. `start` is the first day the change can take (today, or tomorrow if ridden). */
export function returnAfter(answer: ReturnAnswer, stage: number, start: string): string | null {
  if (answer === "easy" || answer === "right") return null;
  return addDays(start, -7 * (answer === "tough" ? stage : Math.max(0, stage - 1)));
}
