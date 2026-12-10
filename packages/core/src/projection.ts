// Forward view (platform comparison, gap 3): what this block should do to FTP, and how hard each
// key session should feel, both logged and checked against what happened. No platform the
// comparison looked at publishes how often its predictions come true; this app shows it.
//
// The block band comes from the goal-plans report's honesty bands (trained riders gain about
// 2-5% threshold over a 12-week block; evidence moderate), scaled by the weeks left and by how
// many key sessions are being done. Difficulty compares a session's level with the rider's level
// for that system (progression.ts), the same scale the levels move on.

import { addDays, daysBetween } from "./dates";
import type { GoalType } from "./goals";
import { EXPECTED_RPE, type System } from "./progression";
import type { ReadinessLevel, SkeletonWeek } from "./skeleton";

/** FTP gain band (%) per 12 weeks by goal. Goals aimed elsewhere (sprint, short climbs) move
 * threshold less; their main gains show in the power profile. */
export const GAIN_PCT: Record<GoalType, [number, number]> = {
  ftp: [2, 5],
  tt10: [2, 5],
  tt25: [2, 5],
  tt50: [2, 5],
  long_climb: [2, 5],
  short_climb: [1, 4],
  sprint_crit_road: [0, 3],
};

export interface BlockProjection {
  metric: "ftp";
  /** FTP the projection starts from (today's). */
  from: number;
  low: number;
  high: number;
  /** Last day of the block. */
  targetDate: string;
  /** Share of planned key sessions done in the last 4 weeks (null before there are any). */
  compliance: number | null;
  basis: string[];
}

export function projectBlock(p: { goal: GoalType; ftp: number; block: SkeletonWeek[]; today: string; compliance?: number | null }): BlockProjection | null {
  const last = p.block.at(-1);
  if (!last) return null;
  const targetDate = addDays(last.start, 6);
  // Weeks that still build fitness: loading weeks from this one on (recovery, taper and race
  // weeks consolidate it).
  const loading = (w: SkeletonWeek) => w.type === "base" || w.type === "build" || w.type === "specialty";
  const total = p.block.filter(loading).length;
  const left = p.block.filter((w) => addDays(w.start, 6) >= p.today && loading(w)).length;
  const [lo, hi] = GAIN_PCT[p.goal];
  // The band is per 12-week block (recovery and taper weeks included); a longer block earns a
  // little more, capped at 1.5×. What's left of it scales with the loading weeks still to come.
  const scale = Math.min(1.5, p.block.length / 12) * (total ? left / total : 0);
  const c = p.compliance ?? null;
  const done = c === null ? 1 : c >= 0.85 ? 1 : c >= 0.6 ? 0.7 : 0.4;
  const basis = [`${lo}-${hi}% per 12 weeks for this goal (trained riders)`, `${left} loading ${left === 1 ? "week" : "weeks"} left`];
  if (c !== null) basis.push(`${Math.round(c * 100)}% of key sessions done in the last 4 weeks`);
  return {
    metric: "ftp",
    from: p.ftp,
    low: Math.round(p.ftp * (1 + (lo * scale * done) / 100)),
    high: Math.round(p.ftp * (1 + (hi * scale * done) / 100)),
    targetDate,
    compliance: c,
    basis,
  };
}

export type Difficulty = "easy" | "steady" | "hard" | "stretch";

export interface DifficultyPrediction {
  label: Difficulty;
  /** Chance of completing it cleanly (score 70+ without it feeling far harder than it should). */
  successPct: number;
  /** RPE it should feel like. */
  expectedRpe: number;
  /** Session level minus the rider's level (readiness added). */
  gap: number;
}

const BANDS: { max: number; label: Difficulty; pct: number }[] = [
  { max: -1, label: "easy", pct: 95 },
  { max: 0.3, label: "steady", pct: 88 },
  { max: 1.2, label: "hard", pct: 70 },
  { max: Infinity, label: "stretch", pct: 45 },
];

export function predictDifficulty(sessionLvl: number, riderLvl: number, system: System, readiness?: ReadinessLevel): DifficultyPrediction {
  const gap = Math.round((sessionLvl - riderLvl + (readiness === "amber" ? 0.5 : readiness === "red" ? 1 : 0)) * 10) / 10;
  const band = BANDS.find((b) => gap <= b.max)!;
  const rpe = EXPECTED_RPE[system] + Math.max(-2, Math.min(2, gap)) * 0.75;
  return { label: band.label, successPct: band.pct, expectedRpe: Math.min(10, Math.round(rpe * 2) / 2), gap };
}

/** The readiness a session's prediction takes into account: a readiness worked out on day `at`
 * speaks for that day and the next only (as amber softening does). One rule for the gauge the
 * rider sees and the prediction logged after the ride, so the record scores the call shown. */
export function readinessFor(date: string, ready?: { state?: ReadinessLevel | null; at?: string | null } | null): ReadinessLevel | undefined {
  if (!ready?.state || !ready.at) return undefined;
  const at = ready.at.slice(0, 10);
  return date >= at && date <= addDays(at, 1) ? ready.state : undefined;
}

/** Whether a key session went cleanly: scored 70+ and didn't feel 2+ RPE harder than expected. */
export function cleanOutcome(system: System, score?: number | null, rpe?: number | null): boolean | null {
  if (typeof score !== "number") return null;
  return score >= 70 && !(typeof rpe === "number" && rpe >= EXPECTED_RPE[system] + 2);
}

export interface PredictionRecord {
  date: string;
  system: System;
  predicted: Difficulty;
  successPct: number;
  clean: boolean;
}

export interface Calibration {
  n: number;
  /** Predicted and actual clean-completion rate, by label. */
  byLabel: { label: Difficulty; n: number; predictedPct: number; actualPct: number }[];
  /** Mean squared error of the success chances (0 perfect, 0.25 a coin flip). */
  brier: number | null;
  /** How many, and what share, went the way the prediction leaned (over or under 50%). */
  agree: number;
  agreePct: number | null;
}

export function calibrate(records: PredictionRecord[]): Calibration {
  const byLabel = BANDS.map((b) => {
    const rs = records.filter((r) => r.predicted === b.label);
    return { label: b.label, n: rs.length, predictedPct: rs.length ? Math.round(rs.reduce((t, r) => t + r.successPct, 0) / rs.length) : b.pct, actualPct: rs.length ? Math.round((rs.filter((r) => r.clean).length / rs.length) * 100) : 0 };
  }).filter((x) => x.n > 0);
  const n = records.length;
  const brier = n ? Math.round((records.reduce((t, r) => t + (r.successPct / 100 - (r.clean ? 1 : 0)) ** 2, 0) / n) * 1000) / 1000 : null;
  const agree = records.filter((r) => (r.successPct >= 50) === r.clean).length;
  return { n, byLabel, brier, agree, agreePct: n ? Math.round((agree / n) * 100) : null };
}

/** A logged block projection set against the FTP on its target date. */
export function projectionOutcome(p: { low: number; high: number; actual: number }): "below" | "within" | "above" {
  return p.actual < p.low ? "below" : p.actual > p.high ? "above" : "within";
}

export const daysLeft = (targetDate: string, today: string) => Math.max(0, daysBetween(today, targetDate));
