// Block skeleton (spec 4.5 step 1): week types, target hours, key budgets and splits.

import { addDays, daysBetween, range, weekStart } from "./dates";
import type { WeekType } from "./types";

import { type Emphasis, emphasisFor, GOAL_PROFILES, type GoalType, type Split, splitFor } from "./goals";

export type { GoalType, Split } from "./goals";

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

/** Default intensity split by week type (spec rule 4); goals refine it (goals.ts splitFor). */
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
/** Default loading weeks between unloads: 4+1 (report: no ratio is proven; readiness guidance is at
 * least as good as fixed plans, Manresa-Rocamora 2021). The cadence controller extends a run by a
 * week when readiness stays green and brings the unload forward when it turns red. */
export const LOADING_RUN = 4;
/** Hard backstop: never more than six loading weeks in a row. */
export const MAX_RUN = 6;

/** Default run by age (Friel and TrainerRoad masters practice): 4 under 40, 3 for 40-49, 2 at 50+. */
export function loadingRunForAge(age?: number): number {
  if (age === undefined || age < 40) return 4;
  return age < 50 ? 3 : 2;
}

export interface SkeletonWeek {
  weekNo: number;
  start: string; // Monday
  type: WeekType;
  targetHours: number;
  keyDefault: number;
  /** The week's long ride in minutes. Grows by 15 min each loading week (TrainerRoad's Dynamic
   * Endurance) towards the goal's need, never more than about a third of the block's weekly hours,
   * and capped by the rider's longest slot that week (fitToAvailability); shorter in recovery,
   * taper and race weeks. */
  longRideMin?: number;
  /** The goal wants a longer ride than the rider's longest slot: the weekend's two rides work as a
   * back-to-back pair and the long-ride efforts go late on Saturday. */
  backToBack?: boolean;
  /** The plan's own recommendation for the week (the block's hours by phase), kept for display
   * when the week is fitted to the rider's available time (fitToAvailability). */
  recommendedHours?: number;
  /** Every hour the rider has time for, when their type sets lower hours (ridertype.ts). */
  fullHours?: number;
  /** Most hard sessions the rider's type allows in a week. */
  keyMax?: number;
  /** Hard sessions are controlled threshold work only (new riders; a regular rider's base). */
  thresholdOnly?: boolean;
  /** A recovery week that keeps the rider's hours but takes the load out: all easy riding and
   * one light key session (a planned unload taken while readiness is green). */
  easyVolume?: boolean;
  /** Why this week unloads: planned on the cadence, or triggered early by readiness (red), which
   * cuts volume 35-45% and leaves slots partly empty. */
  unload?: "planned" | "triggered";
  /** Intensity distribution target for the week (goal and phase). */
  split?: Split;
  /** 1 for the block the rider set up; 2, 3... for blocks that roll on automatically after it. */
  blockNo?: number;
  /** A rolled block's emphasis (goals.ts emphasisFor): which keys build and specialty use. */
  emphasis?: Emphasis;
  /** The taper starts part-way through this loading week (tapers are counted in days back from
   * the race): from this date the days ride at `taperShare` of their time, taper sessions only. */
  taperFrom?: string;
  taperShare?: number;
}

export interface SkeletonInput {
  goal: GoalType;
  start: string; // any day; the block starts on that week's Monday
  hours: number; // rider's chosen build-week hours
  eventDate?: string; // A-race date, if the goal is an event
  weeks?: number; // fixed length; default for no-event goals is three mesocycles
  /** Default loading weeks per mesocycle (cadence; loadingRunForAge). */
  loadingRun?: number;
  /** Loading weeks for particular mesocycles (index from 0), set by the cadence controller. */
  runs?: Record<number, number>;
  /** Mesocycle indexes whose unload was triggered early by readiness. */
  triggered?: number[];
  /** A rolled block's emphasis. */
  emphasis?: Emphasis;
}

export class SkeletonError extends Error {}

/** Recommended hours, nudged to the low end if recent volume is lower (rule from evidence review). */
export function recommendHours(goal: GoalType, recentWeeklyHours?: number): { low: number; high: number; suggested: number } {
  const [low, high] = HOURS_BY_GOAL[goal];
  const suggested = recentWeeklyHours === undefined ? Math.round((low + high) / 2) : Math.min(high, Math.max(low, Math.round(recentWeeklyHours * 1.1)));
  return { low, high, suggested };
}

/** Event blocks run 8-24 weeks (TrainerRoad and Friel conventions; report P2). */
export const MAX_EVENT_WEEKS = 24;

export function buildSkeleton(input: SkeletonInput): SkeletonWeek[] {
  if (input.hours < 4 || input.hours > 25) throw new SkeletonError(`Unrealistic hours: ${input.hours}`);
  const first = weekStart(input.start);
  const profile = GOAL_PROFILES[input.goal];
  const baseRun = Math.min(MAX_RUN, Math.max(2, input.loadingRun ?? LOADING_RUN));
  const runOf = (k: number) => Math.min(MAX_RUN, Math.max(1, input.runs?.[k] ?? baseRun));
  const hasEvent = Boolean(input.eventDate);
  let n: number;
  if (input.eventDate) {
    const days = daysBetween(first, input.eventDate);
    if (days < 0) throw new SkeletonError("Event is before the block starts");
    n = Math.min(MAX_EVENT_WEEKS, Math.floor(days / 7) + 1); // the race week is the last week
  } else if (input.weeks !== undefined) {
    n = input.weeks;
  } else {
    // No event: three mesocycles (base, build, then a third development block ending in an unload
    // with a test), and the next block rolls on with the emphasis moved on.
    n = runOf(0) + runOf(1) + runOf(2) + 3;
  }
  if (n < 2) throw new SkeletonError("Block needs at least 2 weeks");

  const types: WeekType[] = [];
  // Goal taper, counted in days back from the race (report: 7-14 days by goal, Bosquet 2007;
  // Mujika): race week holds the days before the race; whole weeks before it are taper weeks, and
  // any days left over start the taper part-way through the last loading week (taperFrom). At least
  // one loading week always stays.
  const raceDow = input.eventDate ? daysBetween(weekStart(input.eventDate), input.eventDate) : 0;
  const before = hasEvent ? Math.max(0, profile.taper.length - raceDow) : 0;
  // Short blocks keep their training: no whole taper weeks under 6 weeks (a sharpen block), at most
  // one under 12.
  const fullTaper = hasEvent ? Math.max(0, Math.min(n - 2, n < 6 ? 0 : n < 12 ? 1 : 2, Math.floor(before / 7))) : 0;
  const partial = hasEvent && n >= 2 && fullTaper === Math.floor(before / 7) ? before - fullTaper * 7 : 0;
  const shares = profile.taper.weeks;
  const taperShares = Array.from({ length: fullTaper }, (_, i) => shares[shares.length - fullTaper + i] ?? shares[0] ?? 0.55);
  const tail: WeekType[] = hasEvent ? [...taperShares.map(() => "taper" as WeekType), "race"] : ["recovery"];
  const loading = n - tail.length;
  const triggeredAt = new Set<number>();

  if (hasEvent && n < 6) {
    // Sharpen mini-block: loading weeks only, then race week (spec 4.5).
    for (let i = 0; i < loading; i++) types.push("specialty");
  } else {
    // Loading runs between unloads, the run length per mesocycle from the cadence controller.
    // Never an unload right before the tail, and never one that would leave a lone loading week
    // before it (that week joins the run instead, up to the backstop).
    let run = 0;
    let k = 0;
    for (let i = 0; i < loading; i++) {
      const left = loading - i; // weeks still to place, this one included
      if (run >= runOf(k) && left > 1 && !(left === 2 && run < MAX_RUN)) {
        types.push("recovery");
        if (input.triggered?.includes(k)) triggeredAt.add(i);
        run = 0;
        k++;
      } else {
        types.push("build");
        run++;
      }
    }
    // Phase by mesocycle: the last is specialty (race-specific, flat load into the taper), the one
    // before build, earlier ones base. Base is cut first on short runways.
    const mesos: number[][] = [[]];
    types.forEach((t, i) => {
      if (t === "recovery") mesos.push([]);
      else mesos[mesos.length - 1]!.push(i);
    });
    const filled = mesos.filter((m) => m.length > 0);
    filled.forEach((m, j) => {
      const fromEnd = filled.length - j;
      // A block with no event and only two mesocycles is base then build.
      const phase: WeekType = fromEnd === 1 ? (hasEvent || filled.length > 2 ? "specialty" : "build") : fromEnd === 2 ? (hasEvent || filled.length > 2 ? "build" : "base") : "base";
      for (const i of m) types[i] = phase;
    });
  }
  types.push(...tail);
  if (!hasEvent && input.triggered?.includes(types.filter((t) => t === "recovery").length - 1)) triggeredAt.add(types.length - 1);

  const h = input.hours;
  let mesoPos = 0;
  let loadIdx = 0;
  let taperIdx = 0;
  const r15 = (m: number) => Math.floor(m / 15) * 15;
  const need = Math.max(180, profile.longRideNeed);
  return types.map((type, i) => {
    let targetHours: number;
    const overload = mesoPos === 1 || mesoPos === 2; // two weeks of three key sessions (Rønnestad)
    if (type === "recovery") {
      targetHours = h * (triggeredAt.has(i) ? 0.6 : 0.65);
      mesoPos = 0;
    } else if (type === "taper") targetHours = h * (taperShares[taperIdx++] ?? 0.55);
    else if (type === "race") targetHours = h * profile.taper.race;
    else if (type === "specialty") {
      // Specialty holds load flat into the taper (TrainerRoad specialty; Bosquet 2007).
      targetHours = h;
      mesoPos++;
    } else {
      targetHours = h * [0.9, 0.95, 1][Math.min(mesoPos, 2)]!;
      mesoPos++;
    }
    // The taper's first days fall in the last loading week: those days ride at the taper's share.
    const tapersIn = partial > 0 && i === loading - 1 && LOADING.includes(type);
    if (tapersIn) targetHours = targetHours * ((7 - partial) + partial * (shares[0] ?? 0.6)) / 7;
    const hours = Math.round(targetHours * 2) / 2;
    const longRideMin = LOADING.includes(type)
      ? Math.max(150, Math.min(300, need, 180 + 15 * loadIdx++, r15(h * 60 * 0.32)))
      : type === "recovery" ? Math.max(90, Math.min(150, r15(hours * 60 * 0.3))) : type === "taper" ? 120 : 90;
    const split = splitFor(input.goal, type);
    return {
      weekNo: i + 1,
      start: addDays(first, i * 7),
      type,
      targetHours: hours,
      longRideMin,
      ...(split ? { split } : {}),
      ...(type === "recovery" ? { unload: triggeredAt.has(i) ? ("triggered" as const) : ("planned" as const) } : {}),
      ...(tapersIn ? { taperFrom: addDays(input.eventDate!, -profile.taper.length), taperShare: shares[0] ?? 0.6 } : {}),
      ...(input.emphasis ? { emphasis: input.emphasis } : {}),
      // Quality sessions a week: two, the evidence default (Seiler 2013; Sylta 2016); three in the
      // second and third weeks of a build mesocycle, a short overload (Rønnestad 2014/2020); one in
      // recovery and race weeks.
      keyDefault: type === "recovery" || type === "race" ? 1 : type === "build" && overload ? 3 : 2,
    };
  });
}

/** When a block ends, the plan must never run dry: the next block (same goal and hours, no
 * event) starts automatically the Monday after, and again after that, until `until`. The rider
 * is told the block has finished so they can set a new goal or FTP. `opts` carries the cadence
 * (default run, and the controller's runs for the block that holds a given Monday). */
export function withRollingBlocks(sk: SkeletonWeek[], goal: GoalType, hours: number, until: string, opts: { loadingRun?: number; cadenceFor?: (blockStart: string) => Pick<SkeletonInput, "runs" | "triggered"> | undefined } = {}): SkeletonWeek[] {
  const out = sk.map((w) => ({ ...w, blockNo: w.blockNo ?? 1 }));
  let guard = 0;
  while (out.length && addDays(out.at(-1)!.start, 6) < until && guard++ < 20) {
    const start = addDays(out.at(-1)!.start, 7);
    const no = (out.at(-1)!.blockNo ?? 1) + 1;
    const emphasis = emphasisFor(goal, no);
    const next = buildSkeleton({ goal: goal, start, hours, ...(emphasis ? { emphasis } : {}), ...(opts.loadingRun ? { loadingRun: opts.loadingRun } : {}), ...(opts.cadenceFor?.(start) ?? {}) });
    out.push(...next.map((w) => ({ ...w, blockNo: no })));
  }
  return out;
}

/** Where a date sits in its block's cadence: the mesocycle index (0 = first loading run), the
 * week's position in that run (1-based), and the block's first Monday. Null outside loading weeks. */
export function cadencePosition(sk: SkeletonWeek[], date: string): { blockStart: string; meso: number; week: number } | null {
  const idx = sk.findIndex((x) => x.start <= date && date < addDays(x.start, 7));
  const w = sk[idx];
  if (!w || !LOADING.includes(w.type)) return null;
  const block = sk.filter((x) => (x.blockNo ?? 1) === (w.blockNo ?? 1));
  const bi = block.indexOf(w);
  let week = 1;
  while (bi - week >= 0 && LOADING.includes(block[bi - week]!.type)) week++;
  const meso = block.slice(0, bi).filter((x) => x.type === "recovery").length;
  return { blockStart: block[0]!.start, meso, week };
}

export type ReadinessLevel = "green" | "amber" | "red";

/** The cadence controller (report P1): the run that holds `today` is extended by a week while
 * readiness is green (up to the backstop), kept at the default when amber, and cut short when red
 * (the unload starts next week, and cuts volume). The week the rider is in is never turned into an
 * unload mid-week. Returns the runs to pass to buildSkeleton for that block. */
export function cadenceRuns(pos: { meso: number; week: number }, state: ReadinessLevel, baseRun: number): Pick<SkeletonInput, "runs" | "triggered"> {
  if (state === "red") return { runs: { [pos.meso]: pos.week }, triggered: [pos.meso] };
  const want = state === "green" ? Math.min(MAX_RUN, baseRun + 1) : baseRun;
  return { runs: { [pos.meso]: Math.min(MAX_RUN, Math.max(want, pos.week)) } };
}

/** The weeks of the block that contains a date (for "week 3 of 12"). */
export function blockOf(sk: SkeletonWeek[], date: string): SkeletonWeek[] {
  const w = sk.find((x) => x.start <= date && date < addDays(x.start, 7)) ?? sk[0];
  return sk.filter((x) => (x.blockNo ?? 1) === (w?.blockNo ?? 1));
}

/** Fit each week to the time the rider has (as JOIN and TrainerRoad plan within your schedule):
 * loading weeks and planned unloads aim at every available minute; the week's easy day is a
 * recovery ride filling its slot. Planned unloads keep those hours as easy riding (easyVolume).
 * A triggered unload (readiness red) cuts to about 60% of the time and leaves slots part-empty.
 * Taper and race weeks keep the plan's own volume cut. The long ride is capped by the week's
 * longest slot; when that is shorter than the goal wants, the weekend works as a back-to-back pair.
 * The plan's recommendation stays on each week as recommendedHours. */
export function fitToAvailability(sk: SkeletonWeek[], availability: Record<string, number>): SkeletonWeek[] {
  return sk.map((w) => {
    const days = range(w.start, 7).map((d) => availability[d] ?? 0);
    const riding = days.filter((m) => m > 0);
    const recommendedHours = w.recommendedHours ?? w.targetHours;
    if (riding.length === 0) return { ...w, recommendedHours };
    const longest = Math.max(...days);
    const slotCap = w.longRideMin !== undefined && longest < w.longRideMin ? { longRideMin: Math.max(90, Math.floor(longest / 15) * 15), ...(LOADING.includes(w.type) ? { backToBack: true } : {}) } : {};
    if (w.type === "taper" || w.type === "race") return { ...w, recommendedHours, ...slotCap };
    const all = days.reduce((t, m) => t + m, 0) / 60;
    if (w.type === "recovery" && w.unload === "triggered") return { ...w, recommendedHours, ...slotCap, targetHours: Math.min(w.targetHours, Math.floor(all * 0.6 * 4) / 4) };
    // Every day as the rider set it; the week's easy day is a recovery ride in its slot. Days from
    // the taper's start count at the taper's share.
    const tapered = w.taperFrom ? range(w.start, 7).reduce((t, d, i) => t + (d >= w.taperFrom! ? days[i]! * (1 - (w.taperShare ?? 0.6)) : 0), 0) / 60 : 0;
    const hours = Math.floor((all - tapered) * 4) / 4;
    return { ...w, recommendedHours, ...slotCap, targetHours: hours, ...(w.type === "recovery" ? { easyVolume: true } : {}) };
  });
}

/** The cadence decisions in force for one block: loading weeks per mesocycle and which unloads
 * were triggered. Saved between runs, so a decision made earlier (a run extended last week) still
 * holds once the rider is in that week. */
export interface Cadence {
  blockStart: string;
  runs: Record<number, number>;
  triggered: number[];
}

/** The block as planned today: the rider's block, rolling blocks after it until `until`, and the
 * cadence controller applied to the run that holds `today` (green extends it, red cuts it short),
 * on top of the decisions already made (`prior`). The week the rider is in never changes type.
 * Server and app both build the skeleton through this, so they agree on when the unload falls. */
export function plannedSkeleton(input: SkeletonInput, until: string, today: string, readiness?: ReadinessLevel, prior?: Cadence | null): { skeleton: SkeletonWeek[]; cadence?: Cadence } {
  const loadingRun = input.loadingRun ?? LOADING_RUN;
  const build = (cad?: Cadence) => {
    const c = cad ? { runs: cad.runs, triggered: cad.triggered } : undefined;
    const first = buildSkeleton({ ...input, loadingRun, ...(cad && c && cad.blockStart === weekStart(input.start) ? c : {}) });
    return withRollingBlocks(first, input.goal, input.hours, until, { loadingRun, ...(cad && c ? { cadenceFor: (st: string) => (st === cad.blockStart ? c : undefined) } : {}) });
  };
  const sk = build(prior ?? undefined);
  if (!readiness) return { skeleton: sk, ...(prior ? { cadence: prior } : {}) };
  const pos = cadencePosition(sk, today);
  if (!pos) return { skeleton: sk, ...(prior ? { cadence: prior } : {}) };
  const same = prior && prior.blockStart === pos.blockStart ? prior : { blockStart: pos.blockStart, runs: {}, triggered: [] };
  const next = cadenceRuns(pos, readiness, loadingRun);
  const cadence: Cadence = { blockStart: pos.blockStart, runs: { ...same.runs, ...next.runs }, triggered: [...new Set([...same.triggered.filter((k) => k !== pos.meso), ...(next.triggered ?? [])])] };
  return { skeleton: build(cadence), cadence };
}
