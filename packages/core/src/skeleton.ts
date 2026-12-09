// Block skeleton (spec 4.5 step 1): week types, target hours, key budgets and splits.

import { addDays, daysBetween, range, weekStart } from "./dates";
import type { WeekType } from "./types";

export type GoalType = "ftp" | "tt10" | "tt25" | "tt50" | "short_climb" | "long_climb" | "sprint_crit_road";

/** Build-week hours by goal (evidence review, hours table). Commutes excluded. */
export const HOURS_BY_GOAL: Record<GoalType, [number, number]> = {
  ftp: [10, 13],
  tt10: [10, 12],
  tt25: [10, 12],
  tt50: [12, 14],
  short_climb: [11, 14],
  long_climb: [11, 15],
  sprint_crit_road: [11, 15],
};

export interface Split {
  low: number;
  mid: number;
  high: number;
}

/** Target intensity split in % of time (spec rule 4). */
export const SPLIT_BY_TYPE: Record<WeekType, Split | null> = {
  base: { low: 82.5, mid: 12.5, high: 5 },
  build: { low: 77.5, mid: 12.5, high: 10 },
  specialty: { low: 77.5, mid: 7.5, high: 15 },
  recovery: null,
  taper: null,
  race: null,
};

export const KEY_MAX_BY_TYPE: Record<WeekType, number> = {
  base: 3,
  build: 3,
  specialty: 3,
  recovery: 1,
  taper: 3,
  race: 3,
};

const LOADING: WeekType[] = ["base", "build", "specialty"];
/** Loading weeks between easier weeks. */
export const LOADING_RUN = 5;

export interface SkeletonWeek {
  weekNo: number;
  start: string; // Monday
  type: WeekType;
  targetHours: number;
  keyDefault: number;
  /** The week's long ride in minutes. Grows by 15 min each loading week (TrainerRoad's Dynamic
   * Endurance) within the 3-5 h the evidence review sets for durability (Spragg 2022), and never
   * more than about a third of the block's weekly hours; shorter in recovery, taper and race weeks. */
  longRideMin?: number;
  /** The plan's own recommendation for the week (the block's hours by phase), kept for display
   * when the week is fitted to the rider's available time (fitToAvailability). */
  recommendedHours?: number;
  /** A recovery week that keeps the rider's hours but takes the load out: all easy riding and
   * one light key session (the rider's choice instead of a 65% week). */
  easyVolume?: boolean;
  /** 1 for the block the rider set up; 2, 3... for blocks that roll on automatically after it. */
  blockNo?: number;
}

export interface SkeletonInput {
  goal: GoalType;
  start: string; // any day; the block starts on that week's Monday
  hours: number; // rider's chosen build-week hours
  eventDate?: string; // A-race date, if the goal is an event
  weeks?: number; // default 12; ignored when an event sets the length
}

export class SkeletonError extends Error {}

/** Recommended hours, nudged to the low end if recent volume is lower (rule from evidence review). */
export function recommendHours(goal: GoalType, recentWeeklyHours?: number): { low: number; high: number; suggested: number } {
  const [low, high] = HOURS_BY_GOAL[goal];
  const suggested = recentWeeklyHours === undefined ? Math.round((low + high) / 2) : Math.min(high, Math.max(low, Math.round(recentWeeklyHours * 1.1)));
  return { low, high, suggested };
}

export function buildSkeleton(input: SkeletonInput): SkeletonWeek[] {
  if (input.hours < 4 || input.hours > 25) throw new SkeletonError(`Unrealistic hours: ${input.hours}`);
  const first = weekStart(input.start);
  let n: number;
  if (input.eventDate) {
    const days = daysBetween(first, input.eventDate);
    if (days < 0) throw new SkeletonError("Event is before the block starts");
    n = Math.min(12, Math.floor(days / 7) + 1); // the race week is the last week
  } else {
    n = input.weeks ?? 12;
  }
  if (n < 2) throw new SkeletonError("Block needs at least 2 weeks");

  const types: WeekType[] = [];
  const hasEvent = Boolean(input.eventDate);
  const tail: WeekType[] = hasEvent ? (n >= 6 ? ["taper", "race"] : ["race"]) : ["recovery"];
  const loading = n - tail.length;

  if (hasEvent && n < 6) {
    // Sharpen mini-block: loading weeks only, then race week (spec 4.5).
    for (let i = 0; i < loading; i++) types.push("specialty");
  } else {
    // 5:1 loading/recovery (the rider found 3:1 too frequent; the evidence for 3:1 is weak, and
    // easier weeks keep the hours as easy riding); never a recovery week right before the tail.
    let run = 0;
    for (let i = 0; i < loading; i++) {
      if (run === LOADING_RUN && i !== loading - 1) {
        types.push("recovery");
        run = 0;
      } else {
        types.push("build");
        run++;
      }
    }
    // Phase by mesocycle (runs of loading weeks between recovery weeks): the last is
    // specialty, the one before build, earlier ones base. Base is cut first on short runways.
    const mesos: number[][] = [[]];
    types.forEach((t, i) => {
      if (t === "recovery") mesos.push([]);
      else mesos[mesos.length - 1]!.push(i);
    });
    const filled = mesos.filter((m) => m.length > 0);
    filled.forEach((m, k) => {
      const fromEnd = filled.length - k;
      // A block with no event and two mesocycles is base then build (nothing race-specific to sharpen for).
      const phase: WeekType = fromEnd === 1 ? (hasEvent || filled.length > 2 ? "specialty" : "build") : fromEnd === 2 ? (hasEvent || filled.length > 2 ? "build" : "base") : "base";
      for (const i of m) types[i] = phase;
    });
  }
  types.push(...tail);

  const h = input.hours;
  let mesoPos = 0;
  let loadIdx = 0;
  const r15 = (m: number) => Math.floor(m / 15) * 15;
  return types.map((type, i) => {
    let targetHours: number;
    const overload = mesoPos === 1 || mesoPos === 2; // two weeks of three key sessions (Rønnestad)
    if (type === "recovery") {
      targetHours = h * 0.65;
      mesoPos = 0;
    } else if (type === "taper") targetHours = h * 0.55;
    else if (type === "race") targetHours = h * 0.45;
    else {
      targetHours = h * [0.9, 0.95, 1][Math.min(mesoPos, 2)]!;
      mesoPos++;
    }
    const hours = Math.round(targetHours * 2) / 2;
    const longRideMin = LOADING.includes(type)
      ? Math.max(150, Math.min(300, 180 + 15 * loadIdx++, r15(h * 60 * 0.32)))
      : type === "recovery" ? Math.max(90, Math.min(150, r15(hours * 60 * 0.3))) : type === "taper" ? 120 : 90;
    return {
      weekNo: i + 1,
      start: addDays(first, i * 7),
      type,
      targetHours: hours,
      longRideMin,
      // Quality sessions a week: two, the evidence default (Seiler 2013; Sylta 2016); three in the
      // second and third weeks of a build mesocycle, a short overload (Rønnestad 2014/2020); one in
      // recovery and race weeks.
      keyDefault: type === "recovery" || type === "race" ? 1 : type === "build" && overload ? 3 : 2,
    };
  });
}

/** When a block ends, the plan must never run dry: the next block (same goal and hours, no
 * event) starts automatically the Monday after, and again after that, until `until`. The rider
 * is told the block has finished so they can set a new goal or FTP. */
export function withRollingBlocks(sk: SkeletonWeek[], goal: GoalType, hours: number, until: string): SkeletonWeek[] {
  const out = sk.map((w) => ({ ...w, blockNo: w.blockNo ?? 1 }));
  let guard = 0;
  while (out.length && addDays(out.at(-1)!.start, 6) < until && guard++ < 20) {
    const next = buildSkeleton({ goal: goal, start: addDays(out.at(-1)!.start, 7), hours });
    const no = (out.at(-1)!.blockNo ?? 1) + 1;
    out.push(...next.map((w) => ({ ...w, blockNo: no })));
  }
  return out;
}

/** The weeks of the block that contains a date (for "week 3 of 12"). */
export function blockOf(sk: SkeletonWeek[], date: string): SkeletonWeek[] {
  const w = sk.find((x) => x.start <= date && date < addDays(x.start, 7)) ?? sk[0];
  return sk.filter((x) => (x.blockNo ?? 1) === (w?.blockNo ?? 1));
}

/** Fit each week to the time the rider has (as JOIN and TrainerRoad plan within your schedule):
 * loading weeks and recovery weeks aim at every available minute; the week's easy day is a
 * recovery ride filling its slot. Recovery weeks keep those hours as easy
 * riding (easyVolume). Taper and race weeks keep the plan's own volume cut. The plan's
 * recommendation stays on each week as recommendedHours. */
export function fitToAvailability(sk: SkeletonWeek[], availability: Record<string, number>): SkeletonWeek[] {
  return sk.map((w) => {
    const days = range(w.start, 7).map((d) => availability[d] ?? 0);
    const riding = days.filter((m) => m > 0);
    const recommendedHours = w.recommendedHours ?? w.targetHours;
    if (riding.length === 0 || w.type === "taper" || w.type === "race") return { ...w, recommendedHours };
    // Every day as the rider set it; the week's easy day is a recovery ride in its slot.
    const hours = Math.floor((days.reduce((t, m) => t + m, 0) / 60) * 4) / 4;
    return { ...w, recommendedHours, targetHours: hours, ...(w.type === "recovery" ? { easyVolume: true } : {}) };
  });
}
