// Moving ahead: the rider says they're further on than the plan thinks (usually riding that was
// never recorded), and picks the week to be in now. Two things can move: the graded return
// (returning.ts) and the week of the block. A race date never moves, so a block that counts back
// from a race keeps its weeks and only the return can be shortened. Every other rule still applies.

import { addDays, daysBetween, range, weekStart } from "./dates";
import { stepFitness } from "./metrics";
import { activeFlag, returnRamp, stageMinutes, stageOn } from "./returning";
import { blockOf, type Cadence, type SkeletonWeek } from "./skeleton";
import type { HealthFlag, WeekType } from "./types";

export interface AdvanceOption {
  /** "stage:2" = the third week of the return; "week:3" = three weeks on in the block (0 = this
   * week of the block, with the return finished). */
  id: string;
  label: string;
  detail: string;
  hours: number;
}

/** What a move changes. Dates, not offsets, so saving it twice does nothing more. */
export interface Advance {
  /** The return now counts from this day. */
  rampFrom?: string;
  /** Weeks the block's start goes back (so today is that many weeks further on). */
  weeks: number;
}

export const WEEK_NAMES: Record<WeekType, string> = { base: "Base", build: "Build", specialty: "Race-specific", recovery: "Easier week", taper: "Taper", race: "Race week" };
const hard = (n: number) => (n === 0 ? "easy riding only" : n === 1 ? "1 hard session" : `${n} hard sessions`);
const half = (min: number) => Math.round(min / 30) / 2;

/** The weeks the rider can move to, nearest first. None while ill or injured. */
export function advanceOptions(flags: HealthFlag[], skeleton: SkeletonWeek[], today: string, hasRace: boolean): AdvanceOption[] {
  if (activeFlag(flags)) return [];
  const ramp = returnRamp(flags, today);
  const now = stageOn(ramp, today);
  const out: AdvanceOption[] = [];
  if (ramp && now !== null) {
    ramp.stages.forEach((s, i) => {
      const hours = half(stageMinutes(ramp, i, skeleton));
      if (i > now) out.push({ id: `stage:${i}`, label: `Week ${i + 1} of your return`, detail: `Up to ${hours} h, ${hard(s.keys)}`, hours });
    });
  }
  const block = blockOf(skeleton, today);
  const at = block.findIndex((w) => w.start === weekStart(today));
  if (at < 0) return out;
  block.slice(at).forEach((w, n) => {
    if (n === 0 ? !ramp : hasRace) return;
    out.push({ id: `week:${n}`, label: `${ramp ? "Normal training, week" : "Week"} ${w.weekNo} of ${block.length}`, detail: `${WEEK_NAMES[w.type]}, ${w.targetHours} h, ${hard(w.keyDefault)}`, hours: w.targetHours });
  });
  return out;
}

/** The furthest option that asks for no more than about a tenth above what the rider has really been
 * doing. Null when even the next one is a bigger step than that: the plan is about right already. */
export function closestOption(options: AdvanceOption[], hoursAWeek: number): AdvanceOption | null {
  let best: AdvanceOption | null = null;
  for (const o of options) {
    // An easier week further on isn't a sign of being ready for it: stop at the first step too big.
    if (o.hours > hoursAWeek * 1.1) break;
    best = o;
    if (o.id.startsWith("week:")) break;
  }
  return best;
}

/** What choosing an option changes, landing the rider on the first day of that week of the return. */
export function advanceTo(id: string, flags: HealthFlag[], today: string): Advance {
  const n = Number(id.split(":")[1]);
  const ramp = returnRamp(flags, today);
  if (id.startsWith("stage:")) return { rampFrom: addDays(today, -7 * n), weeks: 0 };
  return { ...(ramp ? { rampFrom: addDays(today, -7 * ramp.stages.length) } : {}), weeks: n };
}

/** The latest spell's flags, with the return counted from another day (null = from the day cleared). */
export function withRampFrom(flags: HealthFlag[], rampFrom: string | null): HealthFlag[] {
  const last = flags.map((f) => f.clearedAt ?? "").sort().at(-1);
  return flags.map(({ rampFrom: old, ...f }) => (last && f.clearedAt === last ? { ...f, ...(rampFrom ? { rampFrom } : {}) } : { ...f, ...(old ? { rampFrom: old } : {}) }));
}

/** Cadence decisions belong to a block by its first Monday, so they move with it. */
export const shiftCadence = (c: Cadence, weeks: number): Cadence => (weeks ? { ...c, blockStart: addDays(c.blockStart, -7 * weeks) } : c);

/** Riding the app never saw, in the rider's own words: about this many hours a week between two dates. */
export interface Unrecorded {
  from: string;
  to: string;
  hoursAWeek: number;
}

/** Load for easy-to-steady riding nobody recorded (the same figure untracked hours use). */
const TSS_PER_HOUR = 45;

/** Estimated days for unrecorded riding, spread over the days of the week the rider can ride. A day
 * with a real ride on it is never estimated, so a file uploaded later replaces its estimate. */
export function unrecordedDays(list: Unrecorded[], today: string, isRidingDay: (d: string) => boolean, hasRide: (d: string) => boolean): Map<string, { minutes: number; tss: number }> {
  const out = new Map<string, { minutes: number; tss: number }>();
  for (const u of list) {
    const end = u.to < today ? u.to : addDays(today, -1);
    if (end < u.from) continue;
    const perWeek = range(u.from, 7).filter(isRidingDay).length || 7;
    const minutes = Math.min(180, (u.hoursAWeek * 60) / perWeek);
    for (const d of range(u.from, daysBetween(u.from, end) + 1)) {
      if (hasRide(d) || !isRidingDay(d)) continue;
      if ((out.get(d)?.minutes ?? 0) < minutes) out.set(d, { minutes, tss: (minutes / 60) * TSS_PER_HOUR });
    }
  }
  return out;
}

/** Fitness and fatigue those days add on top of the recorded figures (both are running averages, so
 * the two parts simply add up, and the estimate fades like any other training). */
export function unrecordedFitness(days: Map<string, { tss: number }>, today: string): { ctl: number; atl: number } {
  const first = [...days.keys()].sort()[0];
  let f = { ctl: 0, atl: 0 };
  if (!first) return f;
  for (const d of range(first, daysBetween(first, today))) f = stepFitness(f.ctl, f.atl, days.get(d)?.tss ?? 0);
  return f;
}
