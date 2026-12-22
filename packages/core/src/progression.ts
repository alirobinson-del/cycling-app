// Progression levels (spec 4.5 v3). Each key session has a difficulty level (1-10) for its
// energy system, computed from its dose; the rider has a level per system that moves with how
// sessions go (execution score and RPE). The planner chooses the session and the day; the dose
// is set from the rider's level, so sessions get harder as the rider gets fitter.
// The idea follows TrainerRoad's progression levels; the dose model is our own and approximate.

import { workSteps } from "./analysis";
import { buildSession, LIBRARY, LIBRARY_BY_ID, resolveParams } from "./library";
import { summarise } from "./metrics";
import type { EnergySystem, Params, WeekType, Workout } from "./types";

export const SYSTEMS = ["endurance", "tempo", "threshold", "vo2", "anaerobic", "sprint"] as const;
export type System = (typeof SYSTEMS)[number];
export type Levels = Record<System, number>;

export const SYSTEM_NAMES: Record<System, string> = { endurance: "Endurance", tempo: "Tempo", threshold: "Threshold", vo2: "VO2max", anaerobic: "Anaerobic", sprint: "Sprint" };

/** Starting levels before any sessions are recorded. */
/** Starting levels for a trained rider: around each session's standard dose. */
export const DEFAULT_LEVELS: Levels = { endurance: 6, tempo: 5.5, threshold: 5.5, vo2: 5, anaerobic: 5, sprint: 5 };

export function systemOf(es: EnergySystem): System | null {
  if (es === "recovery" || es === "test") return null;
  if (es === "race_pace") return "threshold";
  return es;
}

/** Reference intensity (%FTP) for each system: work above it counts disproportionately more. */
const REF: Record<System, number> = { endurance: 65, tempo: 82, threshold: 97, vo2: 112, anaerobic: 135, sprint: 170 };

/** Training dose of a workout for its system. */
function dose(w: Workout, sys: System): number {
  if (sys === "endurance") {
    // Endurance: time, with a bonus for any sustained harder work inside the ride.
    const s = summarise(w);
    return s.minutes * 60 + workSteps(w).reduce((t, st) => t + st.durationS * 0.5, 0);
  }
  const steps = workSteps(w);
  if (steps.length === 0) return 1;
  const work = steps.reduce((t, st) => t + st.durationS * ((st.lowPct + st.highPct) / 2 / REF[sys]) ** 4, 0);
  const plainWork = steps.reduce((t, st) => t + st.durationS, 0);
  const first = steps[0]!.plannedStartS;
  const last = steps.at(-1)!;
  const span = last.plannedStartS + last.durationS - first;
  const density = span > 0 ? plainWork / span : 1; // short rests make the same work harder
  return work * (0.7 + 0.6 * density);
}

/** A grid of parameter settings across each range (for calibration and dose setting). */
export function paramGrid(id: string, perParam = 4): Params[] {
  const e = LIBRARY_BY_ID[id]!;
  const keys = Object.keys(e.params);
  let grid: Params[] = [{}];
  for (const k of keys) {
    const p = e.params[k]!;
    const vals = [...new Set(Array.from({ length: perParam }, (_, i) => Math.round(p.min + ((p.max - p.min) * i) / (perParam - 1))))];
    grid = grid.flatMap((g) => vals.map((v) => ({ ...g, [k]: v })));
  }
  return grid.map((g) => resolveParams(e, g));
}

let calibration: Record<System, { lo: number; hi: number }> | null = null;
function calibrate() {
  if (calibration) return calibration;
  const c = Object.fromEntries(SYSTEMS.map((s) => [s, { lo: Infinity, hi: 0 }])) as Record<System, { lo: number; hi: number }>;
  for (const e of LIBRARY) {
    const sys = systemOf(e.energySystem);
    if (!sys || (!e.isKey && sys !== "endurance" && sys !== "tempo")) continue;
    for (const p of paramGrid(e.id, 3)) {
      const d = dose(buildSession(e.id, p), sys);
      c[sys].lo = Math.min(c[sys].lo, d);
      c[sys].hi = Math.max(c[sys].hi, d);
    }
  }
  calibration = c;
  return c;
}

/** Difficulty level (1-10) of a session with these parameters, for its system. */
export function sessionLevel(id: string, params: Params = {}): { system: System; level: number } | null {
  const e = LIBRARY_BY_ID[id];
  if (!e) return null;
  const sys = systemOf(e.energySystem);
  if (!sys) return null;
  const { lo, hi } = calibrate()[sys];
  const d = dose(buildSession(id, params), sys);
  const level = 1 + (9 * Math.log(Math.max(d, lo) / lo)) / Math.log(hi / lo);
  return { system: sys, level: Math.round(Math.min(10, Math.max(1, level)) * 10) / 10 };
}

/** Expected RPE for a well-judged session of each system (used to spot "much harder than it should be"). */
export const EXPECTED_RPE: Record<System, number> = { endurance: 4, tempo: 6, threshold: 7, vo2: 8, anaerobic: 9, sprint: 9 };

export interface LevelOutcome {
  /** Execution score 0-100, or undefined for rides without reps (endurance). */
  score?: number;
  /** Share of planned time ridden (0-1), for endurance. */
  completion?: number;
  rpe?: number;
}

/** The rider's new level after a session of `sessionLvl` with this outcome. */
export function nextLevel(current: number, sessionLvl: number, sys: System, o: LevelOutcome): number {
  const expected = EXPECTED_RPE[sys];
  const tooHard = o.rpe !== undefined && o.rpe >= expected + 2;
  const easy = o.rpe !== undefined && o.rpe <= expected - 1;
  const score = o.score ?? (o.completion !== undefined ? Math.round(Math.min(1, o.completion) * 100) : undefined);
  let next = current;
  if (score === undefined) return current;
  if (score >= 85 && !tooHard) {
    // Success: progress only if the session was near or above the current level.
    // Steps shrink as the level climbs (diminishing returns: a 12-week block typically adds
    // 2-5% FTP, so the dose shouldn't race to the top of every range within one block).
    // A session above the current level earns part of the gap on top.
    const step = (easy ? 0.4 : 0.25) * Math.max(0.3, (10 - current) / 5);
    if (sessionLvl >= current - 0.5) next = Math.min(current + step + 0.3 * Math.max(0, sessionLvl - current), current + 1);
  } else if (score >= 60 && !tooHard) {
    // Partly done (e.g. a rep skipped): hold. Only a clean session moves the level up.
  } else {
    // Endurance and tempo ride on time, not on a limit reached: a short or missed easy ride costs
    // half a level. A failed key session can cost more, as it says what the rider can hold, but
    // never more than one level a session.
    next = sys === "endurance" || sys === "tempo" ? current - 0.5 : Math.max(current - 1, Math.min(current, sessionLvl) - 0.5);
  }
  return Math.round(Math.min(10, Math.max(1, next)) * 10) / 10;
}

/** Target level for a key session in a week of this type. */
export function targetLevel(current: number, weekType: WeekType): number {
  const delta: Record<WeekType, number> = { base: 0, build: 0.3, specialty: 0.3, recovery: -1.5, taper: -1, race: -1.5 };
  return Math.min(10, Math.max(1, current + delta[weekType]));
}

/** Parameters for this session that come closest to the target level within the time available.
 * Prefers not to overshoot by more than 0.3. Returns null if nothing fits the time. */
export function paramsForLevel(id: string, target: number, maxMinutes = Infinity, fixed: Params = {}): Params | null {
  // Progress volume before intensity: power targets (%FTP params) are kept near their defaults
  // unless volume alone can't reach the level. `fixed` holds parameters the goal sets (a race
  // pace, say) that the level must not move.
  const e = LIBRARY_BY_ID[id]!;
  const def = resolveParams(e, fixed);
  let best: { p: Params; score: number } | null = null;
  const grid = Object.keys(fixed).length ? [...new Map(paramGrid(id, 5).map((g) => resolveParams(e, { ...g, ...fixed })).map((g) => [JSON.stringify(g), g])).values()] : paramGrid(id, 5);
  for (const p of grid) {
    if (summarise(buildSession(id, p)).minutes > maxMinutes) continue;
    const l = sessionLevel(id, p)?.level ?? 0;
    const over = l - target;
    const intensityShift = Object.keys(p).filter((k) => /pct$/.test(k)).reduce((t, k) => t + Math.abs(p[k]! - def[k]!), 0);
    const score = (over > 0.3 ? 10 + over : Math.abs(over)) + 0.04 * intensityShift;
    if (!best || score < best.score) best = { p, score };
  }
  return best?.p ?? null;
}

/** Detraining: after two weeks without a session in a system, its level eases off 0.25 a week
 * (at most 3 levels), so the first sessions back after a break or illness aren't too hard.
 * Fitness is lost more slowly than it's gained, so this errs on the gentle side. */
export function decayLevels(levels: Levels, lastSession: Partial<Record<System, string>>, today: string): Levels {
  const out = { ...levels };
  for (const sys of SYSTEMS) {
    const last = lastSession[sys];
    if (!last) continue;
    const idleWeeks = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`)) / (7 * 86_400_000);
    if (idleWeeks <= 2) continue;
    const drop = Math.min(3, (idleWeeks - 2) * 0.25);
    out[sys] = Math.round(Math.max(1, levels[sys] - drop) * 10) / 10;
  }
  return out;
}
