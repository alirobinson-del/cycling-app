// Goal profiles (report "Goal specific cycling training plans", 2026-12): one engine, seven goals.
// Each goal differs in its two key sessions by phase, its intensity distribution, how long its
// long ride wants to be and how long its taper runs. Everything else (two keys a week, the rest
// mostly easy, progression by time in zone, recovery cadence) is shared.
//
// Key A sits in the shorter midweek slot (Wednesday for a rider who lifts heavy on Monday):
// VO2 or short threshold work that fits 75 minutes. Key B sits in a long weekend slot: the
// longer threshold or race-pace work, done fresh, with endurance after it.

import type { Params, WeekType } from "./types";

export type GoalType = "ftp" | "tt10" | "tt25" | "tt50" | "short_climb" | "long_climb" | "sprint_crit_road";

export interface KeyChoice {
  id: string;
  params?: Params;
  /** A: midweek, short slot. B: weekend, long slot. */
  role?: "A" | "B";
  /** The profile's own choice when this one was rotated in for variety. */
  from?: KeyChoice;
}

export interface Split {
  low: number;
  mid: number;
  high: number;
}

export type Phase = "base" | "build" | "specialty";

export interface GoalProfile {
  label: string;
  /** Key sessions by phase: [Key A, Key B], in that priority. */
  keys: Record<Phase, [KeyChoice, KeyChoice]>;
  /** Short sessions for the last weeks (taper and race-week sharpening). */
  taperKeys: KeyChoice[];
  /** Intensity distribution (% of time low / middle / high) by phase. */
  split: Record<Phase, Split>;
  /** Taper weeks before race week, as fractions of the block's hours, then race week. The taper
   * length follows the load before it (Mujika): longest for the 50-mile TT. Bosquet 2007: 8-14
   * days, volume cut 41-60%, intensity kept. `length` is the taper in days before the race (the
   * middle of the `days` range): the skeleton counts back that many days from the race, so a
   * Saturday race and a Tuesday race both get the taper the goal needs, not whole weeks. */
  taper: { weeks: number[]; race: number; days: string; length: number };
  /** Long ride the goal would like in specialty (minutes); capped by the rider's longest slot. */
  longRideNeed: number;
  /** What one line of the plan says about this goal's method. */
  method: string;
  /** Expected threshold gain for a trained rider over a 12-week block (report, honesty bands). */
  expectedGain: string;
}

const K = (id: string, role: "A" | "B", params?: Params): KeyChoice => (params ? { id, role, params } : { id, role });

const BASE_SPLIT: Split = { low: 82.5, mid: 12.5, high: 5 };
const BUILD_SPLIT: Split = { low: 77.5, mid: 12.5, high: 10 };

export const GOAL_PROFILES: Record<GoalType, GoalProfile> = {
  ftp: {
    label: "FTP",
    keys: {
      // Extensive threshold in volume first (Sylta 2016: long intervals gave the fastest early
      // gains), short VO2 alongside (Rønnestad 30/15).
      base: [K("vo2-30-15", "A"), K("sub-threshold-4x16", "B", { reps: 3, rep_min: 12 })],
      build: [K("threshold-4x8", "A"), K("threshold-2x15", "B")],
      // VO2 added and threshold reps lengthened towards 2 × 30 / 1 × 45.
      specialty: [K("vo2-5x4", "A"), K("threshold-2x20", "B", { reps: 2, rep_min: 20 })],
    },
    taperKeys: [K("threshold-4x8", "A", { reps: 3, rep_min: 6 }), K("vo2-5x4", "B", { reps: 4, rep_min: 3 })],
    split: { base: BASE_SPLIT, build: { low: 77.5, mid: 15, high: 7.5 }, specialty: { low: 77.5, mid: 15, high: 7.5 } },
    taper: { weeks: [0.6], race: 0.5, days: "7-10", length: 9 },
    longRideNeed: 210,
    method: "Long threshold intervals in volume (Sylta 2016), with short VO2 work alongside; threshold reps lengthen before watts rise.",
    expectedGain: "+2-5% threshold power per 12 weeks for a trained rider; time to exhaustion at FTP rises separately.",
  },
  tt10: {
    label: "10-mile TT",
    keys: {
      base: [K("vo2-30-15", "A"), K("threshold-3x12", "B", { reps: 3, rep_min: 10 })],
      // VO2 and above-race-pace (Stepto 1999; Laursen 2002), race pace on the TT bike.
      build: [K("vo2-5x4", "A"), K("race-pace-3x10", "B", { reps: 3, rep_min: 8, work_pct: 104 })],
      specialty: [K("vo2-pmax", "A"), K("race-pace-3x10", "B", { reps: 2, rep_min: 10, work_pct: 105 })],
    },
    taperKeys: [K("race-pace-3x10", "A", { reps: 2, rep_min: 8, work_pct: 104 }), K("vo2-5x4", "B", { reps: 4, rep_min: 3 })],
    split: { base: BASE_SPLIT, build: BUILD_SPLIT, specialty: { low: 77.5, mid: 9, high: 13.5 } },
    taper: { weeks: [0.6], race: 0.5, days: "7-10", length: 9 },
    longRideNeed: 180,
    method: "VO2 and above-race-pace intervals in build, then race pace (103-106% FTP) in position.",
    expectedGain: "+2-5% for a trained rider; most of the time gain comes from position and pacing.",
  },
  tt25: {
    label: "25-mile TT",
    keys: {
      base: [K("vo2-30-15", "A"), K("sub-threshold-4x16", "B", { reps: 3, rep_min: 14 })],
      build: [K("threshold-4x8", "A"), K("race-pace-3x10", "B", { reps: 3, rep_min: 12, work_pct: 98 })],
      // Threshold in position is the whole game: 40-60 min a week at 95-100%.
      specialty: [K("vo2-5x4", "A"), K("race-pace-1x40", "B", { rep_min: 40, work_pct: 96 })],
    },
    taperKeys: [K("race-pace-3x10", "A", { reps: 3, rep_min: 8, work_pct: 98 }), K("vo2-5x4", "B", { reps: 4, rep_min: 3 })],
    split: { base: BASE_SPLIT, build: BUILD_SPLIT, specialty: { low: 75, mid: 11, high: 14 } },
    taper: { weeks: [0.55], race: 0.45, days: "10-12", length: 11 },
    longRideNeed: 210,
    method: "Threshold in position: long intervals at 95-100% of TT FTP (Sylta 2016; Rosenblat 2021: bout length matters).",
    expectedGain: "+2-5% for a trained rider, plus aero and pacing gains.",
  },
  tt50: {
    label: "50-mile TT",
    keys: {
      base: [K("vo2-30-15", "A"), K("sub-threshold-4x16", "B", { reps: 3, rep_min: 16 })],
      build: [K("threshold-2x15", "A"), K("race-pace-long", "B", { rep_min: 45, work_pct: 90 })],
      // Durability and fuelling: long race-pace blocks at 88-92% with 70-90 g/h.
      specialty: [K("threshold-3x12", "A", { reps: 3, rep_min: 15, work_pct: 97 }), K("race-pace-long", "B", { rep_min: 75, work_pct: 89 })],
    },
    taperKeys: [K("race-pace-long", "A", { rep_min: 40, work_pct: 90 }), K("threshold-3x12", "B", { reps: 3, rep_min: 10 })],
    split: { base: BASE_SPLIT, build: BUILD_SPLIT, specialty: { low: 70, mid: 18, high: 12 } },
    taper: { weeks: [0.6, 0.5], race: 0.45, days: "12-14", length: 14 },
    longRideNeed: 270,
    method: "Durability, fuelling and comfort in position at 88-92%: long sub-threshold blocks done tired.",
    expectedGain: "+2-5% threshold; smaller power loss when tired (durability) is the bigger, separate win.",
  },
  short_climb: {
    label: "Short climbs",
    keys: {
      base: [K("vo2-30-15", "A"), K("climb-repeats-threshold", "B")],
      // A VO2 block (twice a week), then about four weeks of W′ work.
      build: [K("vo2-30-15", "A"), K("vo2-hill-repeats", "B")],
      specialty: [K("pursuit-2min", "A"), K("punchy-climbs", "B")],
    },
    taperKeys: [K("vo2-5x4", "A", { reps: 4, rep_min: 3 }), K("sprints-short", "B", { reps: 6 })],
    split: { base: BASE_SPLIT, build: BUILD_SPLIT, specialty: { low: 80, mid: 10, high: 10 } },
    taper: { weeks: [0.6], race: 0.5, days: "7-10", length: 9 },
    longRideNeed: 210,
    method: "A VO2 block, then about four weeks of W′ work and surge-and-hold climbs; losing 1 kg is worth about 3.7 W.",
    expectedGain: "+3-6% 5-minute power for a trained rider over a block.",
  },
  long_climb: {
    label: "Long climbs",
    keys: {
      base: [K("vo2-30-15", "A"), K("climb-repeats-threshold", "B")],
      build: [K("threshold-4x8", "A"), K("threshold-2x15", "B")],
      // Durability climbs: threshold efforts late in the long ride.
      specialty: [K("threshold-2x15", "A"), K("long-ride-late-efforts", "B")],
    },
    taperKeys: [K("threshold-4x8", "A", { reps: 3, rep_min: 6 }), K("vo2-5x4", "B", { reps: 4, rep_min: 3 })],
    split: { base: BASE_SPLIT, build: BUILD_SPLIT, specialty: { low: 78, mid: 13.5, high: 8.5 } },
    taper: { weeks: [0.6], race: 0.5, days: "10-14", length: 12 },
    longRideNeed: 240,
    method: "FTP work plus climbing-specific threshold reps, then climbs late in long rides (durability).",
    expectedGain: "+2-5% threshold; holding it late in a ride is a separate, measurable gain.",
  },
  sprint_crit_road: {
    label: "Sprint, crit and road racing",
    keys: {
      // Real sprints (Kristoffersen 2019: 3 × 4 maximal 4-8 s), VO2 and race simulations.
      base: [K("vo2-30-15", "A"), K("sprints-kristoffersen", "B")],
      build: [K("vo2-5x4", "A"), K("sprints-kristoffersen", "B", { sets: 3, rep_s: 10 })],
      specialty: [K("crit-simulation", "A"), K("sprints-short", "B", { reps: 8, rep_s: 15 })],
    },
    taperKeys: [K("vo2-5x4", "A", { reps: 4, rep_min: 3 }), K("sprints-short", "B", { reps: 6 })],
    split: { base: BASE_SPLIT, build: BUILD_SPLIT, specialty: { low: 80, mid: 10, high: 10 } },
    taper: { weeks: [0.6], race: 0.5, days: "7-14", length: 10 },
    longRideNeed: 240,
    method: "Maximal sprints (Kristoffersen 2019), VO2 work and race simulations; races count as key sessions.",
    expectedGain: "+5-8% peak and 30 s power from sprint training; threshold holds.",
  },
};

export const isPhase = (t: WeekType): t is Phase => t === "base" || t === "build" || t === "specialty";

/** The intensity distribution for a week, or null for weeks without one (recovery, taper, race). */
export function splitFor(goal: GoalType | undefined, type: WeekType): Split | null {
  if (!isPhase(type)) return null;
  return GOAL_PROFILES[goal ?? "ftp"].split[type];
}

/** What a block that rolls on after the rider's block concentrates on (no-event goals). Rolling
 * blocks used to repeat the same three mesocycles, which goes stale over a long season; coach
 * practice rotates the emphasis: extensive threshold (long reps under threshold), then VO2, then
 * intensive threshold (shorter reps at and just over it). Base weeks stay as the goal sets them. */
export type Emphasis = "extensive" | "vo2" | "intensive";
export const EMPHASIS_ORDER: Emphasis[] = ["extensive", "vo2", "intensive"];
export const EMPHASIS_NAMES: Record<Emphasis, string> = { extensive: "Extensive threshold", vo2: "VO2 max", intensive: "Intensive threshold" };
export const EMPHASIS_WHY: Record<Emphasis, string> = {
  extensive: "Long reps just under threshold build how long you can hold it (Sylta 2016: long intervals gave the fastest early gains).",
  vo2: "Two VO2 sessions a week raise the ceiling threshold sits under (Rønnestad 2014/2020: short intervals; Hebisz 2021: a VO2 block).",
  intensive: "Shorter reps at and just over threshold turn the bigger ceiling into watts at FTP (Seiler 2013).",
};

/** Key sessions by emphasis for build and specialty, [Key A, Key B]. */
const EMPHASIS_KEYS: Record<Emphasis, Record<"build" | "specialty", [KeyChoice, KeyChoice]>> = {
  extensive: {
    build: [K("vo2-30-15", "A"), K("sub-threshold-4x16", "B", { reps: 3, rep_min: 15 })],
    specialty: [K("vo2-5x4", "A"), K("threshold-2x20", "B", { reps: 2, rep_min: 20 })],
  },
  vo2: {
    build: [K("vo2-5x4", "A"), K("vo2-30-15", "B")],
    specialty: [K("vo2-6x3", "A"), K("threshold-2x15", "B")],
  },
  intensive: {
    build: [K("threshold-4x8", "A"), K("threshold-2x15", "B")],
    specialty: [K("threshold-5x6", "A"), K("threshold-2x20", "B", { reps: 2, rep_min: 20 })],
  },
};

/** Goals whose rolled blocks rotate emphasis, and which keys it replaces: the FTP and long-climb
 * goals train threshold and VO2, so both keys rotate; the TT goals keep their race-pace Key B and
 * rotate only Key A; short climbs and sprints have their own block shape (VO2 then W′, sprints)
 * and keep it. */
const ROTATES: Partial<Record<GoalType, "both" | "A">> = { ftp: "both", long_climb: "both", tt10: "A", tt25: "A", tt50: "A" };

/** The emphasis of the n-th block (1 = the rider's own, which follows the goal as set). */
export function emphasisFor(goal: GoalType, blockNo: number): Emphasis | undefined {
  if (blockNo < 2 || !ROTATES[goal]) return undefined;
  return EMPHASIS_ORDER[(blockNo - 2) % EMPHASIS_ORDER.length];
}

/** A phase's [Key A, Key B] for the goal, with a rolled block's emphasis applied. */
export function keysFor(goal: GoalType, phase: Phase, emphasis?: Emphasis): [KeyChoice, KeyChoice] {
  const own = GOAL_PROFILES[goal].keys[phase];
  const how = ROTATES[goal];
  if (!emphasis || !how || phase === "base") return own;
  const e = EMPHASIS_KEYS[emphasis][phase];
  return how === "both" ? e : [e[0], own[1]];
}

/** Every key session a goal can name in any phase or emphasis (so none is swapped as off-plan). */
export function namedKeys(goal: GoalType): Set<string> {
  const p = GOAL_PROFILES[goal];
  const ids = [...Object.values(p.keys).flat(), ...p.taperKeys].map((k) => k.id);
  if (ROTATES[goal]) for (const e of EMPHASIS_ORDER) for (const ph of ["build", "specialty"] as const) ids.push(...keysFor(goal, ph, e).map((k) => k.id));
  return new Set(ids);
}
