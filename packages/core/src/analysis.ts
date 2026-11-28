// Post-ride analysis (spec 4.3): match planned reps to laps or detected efforts, score
// execution, compute decoupling and bests, and flag implausible data. Pure function.

import type { Step, Workout } from "./types";

export interface RideStreams {
  /** One value per second. Empty or all-zero means no power meter data. */
  watts: number[];
  heartrate?: number[];
  /** Lap boundaries in seconds from start (from button presses). */
  laps?: { startS: number; endS: number }[];
}

export interface RiderLimits {
  ftp: number;
  maxHr?: number;
  /** All-time bests by duration in seconds, for plausibility checks. */
  allTimeBests?: Record<number, number>;
}

export interface RepResult {
  index: number;
  targetLowW: number;
  targetHighW: number;
  durationS: number;
  startS: number;
  avgW: number;
  peak3sW: number;
  inRange: boolean;
  matchedBy: "lap" | "auto";
}

export type Flag = "no_power" | "power_spike" | "hr_implausible" | "auto_matched" | "incomplete";

export interface RideFacts {
  durationS: number;
  hasPower: boolean;
  avgW?: number;
  reps: RepResult[];
  plannedReps: number;
  executionScore?: number;
  repCv?: number;
  decouplingPct?: number;
  bests: Record<number, number>;
  flags: Flag[];
  /** Set when the planned session was ridden across several uploads: how many, and their ids. */
  combinedFrom?: string[];
  /** Set on an extra ride that day (commute, easy spin, the other half of a split ride). */
  extraTo?: string | null;
}

/** Join several rides from one day into one stream, in time order, with a short zero gap
 * between files, so a session split across uploads is matched as one. Returns each part's
 * offset into the joined stream. */
export function joinRides(parts: RideStreams[], gapS = 60): { streams: RideStreams; offsets: number[] } {
  const watts: number[] = [];
  const heartrate: number[] = [];
  const laps: { startS: number; endS: number }[] = [];
  const offsets: number[] = [];
  parts.forEach((pt, i) => {
    if (i > 0) for (let k = 0; k < gapS; k++) { watts.push(0); heartrate.push(0); }
    const off = watts.length;
    offsets.push(off);
    for (const w of pt.watts) watts.push(w);
    const hr = pt.heartrate ?? [];
    for (let k = 0; k < pt.watts.length; k++) heartrate.push(hr[k] ?? 0);
    for (const l of pt.laps ?? []) laps.push({ startS: l.startS + off, endS: l.endS + off });
  });
  return { streams: { watts, heartrate, laps }, offsets };
}

export const BEST_DURATIONS = [5, 60, 300, 480, 1200, 3600];

interface WorkStep extends Step {
  index: number;
  plannedStartS: number;
}

/** Work steps are efforts at or above tempo, outside warm-up and cool-down blocks. */
export function workSteps(w: Workout): WorkStep[] {
  const out: WorkStep[] = [];
  let t = 0;
  let i = 0;
  for (const b of w.blocks) {
    const skip = /warm|cool/i.test(b.title ?? "");
    for (let r = 0; r < b.repeat; r++) {
      for (const s of b.steps) {
        if (!skip && (s.lowPct + s.highPct) / 2 >= 76 && s.durationS >= 8) out.push({ ...s, index: i++, plannedStartS: t });
        t += s.durationS;
      }
    }
  }
  return out;
}

function prefix(xs: number[]): number[] {
  const p = new Array<number>(xs.length + 1);
  p[0] = 0;
  for (let i = 0; i < xs.length; i++) p[i + 1] = p[i]! + (xs[i] ?? 0);
  return p;
}

const mean = (p: number[], a: number, b: number) => (b > a ? (p[b]! - p[a]!) / (b - a) : 0);

function bestOver(p: number[], dur: number): number {
  const n = p.length - 1;
  if (n < dur) return 0;
  let best = 0;
  for (let i = 0; i + dur <= n; i++) best = Math.max(best, (p[i + dur]! - p[i]!) / dur);
  return best;
}

function peakIn(p: number[], a: number, b: number, dur: number): number {
  let best = 0;
  for (let i = a; i + dur <= b; i++) best = Math.max(best, (p[i + dur]! - p[i]!) / dur);
  return best;
}

export function analyseRide(streams: RideStreams, plan: Workout | null, rider: RiderLimits): RideFacts {
  const watts = streams.watts;
  const n = watts.length;
  const flags: Flag[] = [];
  const hasPower = n > 0 && watts.some((w) => w > 0);
  const facts: RideFacts = { durationS: n, hasPower, reps: [], plannedReps: 0, bests: {}, flags };

  if (streams.heartrate && rider.maxHr && streams.heartrate.some((h) => h > rider.maxHr! + 5)) flags.push("hr_implausible");
  if (!hasPower) {
    flags.push("no_power");
    return facts;
  }

  // Plausibility: clip spikes so they don't poison bests or rep averages.
  const clean = watts.map((w) => (w > 2500 ? 0 : Math.max(0, w)));
  if (clean.some((w, i) => w !== watts[i])) flags.push("power_spike");
  const p = prefix(clean);
  facts.avgW = Math.round(mean(p, 0, n));

  for (const d of BEST_DURATIONS) {
    const b = bestOver(p, d);
    if (b <= 0) continue;
    const allTime = rider.allTimeBests?.[d];
    if (allTime && b > allTime * 1.05) {
      if (!flags.includes("power_spike")) flags.push("power_spike");
      continue; // excluded from bests until confirmed
    }
    facts.bests[d] = Math.round(b);
  }

  if (!plan) return facts;
  const steps = workSteps(plan);
  facts.plannedReps = steps.length;
  if (steps.length === 0) {
    facts.decouplingPct = decoupling(clean, streams.heartrate);
    return facts;
  }

  // Match by laps first: a lap whose length is within 25% of the step and in sequence.
  const laps = [...(streams.laps ?? [])].sort((a, b) => a.startS - b.startS);
  let lapCursor = 0;
  let timeCursor = 0;
  let usedAuto = false;
  for (const s of steps) {
    let match: { startS: number; endS: number; by: "lap" | "auto" } | null = null;
    for (let li = lapCursor; li < laps.length; li++) {
      const lap = laps[li]!;
      const len = lap.endS - lap.startS;
      if (lap.startS >= timeCursor && Math.abs(len - s.durationS) <= 0.25 * s.durationS && mean(p, lap.startS, Math.min(lap.endS, n)) >= 0.85 * (s.lowPct / 100) * rider.ftp) {
        match = { startS: lap.startS, endS: Math.min(lap.endS, n), by: "lap" };
        lapCursor = li + 1;
        break;
      }
    }
    if (!match) {
      // Auto-detect: best window of the step's length within a search budget.
      const budget = 600 + Math.max(0, s.plannedStartS - timeCursor);
      let bestStart = -1;
      let bestAvg = 0;
      for (let t = timeCursor; t + s.durationS <= Math.min(n, timeCursor + budget + s.durationS); t++) {
        const a = mean(p, t, t + s.durationS);
        if (a > bestAvg) {
          bestAvg = a;
          bestStart = t;
        }
      }
      if (bestStart >= 0 && bestAvg >= 0.8 * (s.lowPct / 100) * rider.ftp) {
        match = { startS: bestStart, endS: bestStart + s.durationS, by: "auto" };
        usedAuto = true;
      }
    }
    if (!match) continue;
    timeCursor = match.endS;
    const lowW = (s.lowPct / 100) * rider.ftp;
    const highW = (s.highPct / 100) * rider.ftp;
    const avg = mean(p, match.startS, match.endS);
    const peak3 = peakIn(p, match.startS, match.endS, Math.min(3, match.endS - match.startS));
    // Pacing rule by rep length (spec 4.3): sprints judged on 3 s peak, others on average
    // with ±3% tolerance for reps of 4 minutes or more.
    const tol = s.durationS >= 240 ? 0.03 : 0.05;
    const inRange = s.durationS < 30 ? peak3 >= lowW * (1 - tol) : avg >= lowW * (1 - tol) && avg <= highW * (1 + tol);
    facts.reps.push({
      index: s.index,
      targetLowW: Math.round(lowW),
      targetHighW: Math.round(highW),
      durationS: match.endS - match.startS,
      startS: match.startS,
      avgW: Math.round(avg),
      peak3sW: Math.round(peak3),
      inRange,
      matchedBy: match.by,
    });
  }
  if (usedAuto) flags.push("auto_matched");
  if (facts.reps.length < steps.length) flags.push("incomplete");

  if (facts.reps.length > 0) {
    const avgs = facts.reps.map((r) => r.avgW);
    const m = avgs.reduce((a, b) => a + b, 0) / avgs.length;
    const sd = Math.sqrt(avgs.reduce((a, b) => a + (b - m) ** 2, 0) / avgs.length);
    facts.repCv = m > 0 ? sd / m : 0;
    const hit = facts.reps.filter((r) => r.inRange).length / steps.length;
    const evenness = 1 - Math.min(1, facts.repCv / 0.1);
    const completion = facts.reps.length / steps.length;
    facts.executionScore = Math.round(60 * hit + 20 * evenness + 20 * completion);
  } else {
    facts.executionScore = 0;
  }
  return facts;
}

/** Power:HR decoupling between the first and second half, in %. Undefined without HR. */
export function decoupling(watts: number[], hr?: number[]): number | undefined {
  if (!hr || hr.length !== watts.length || watts.length < 1200) return undefined;
  const half = Math.floor(watts.length / 2);
  const ratio = (a: number, b: number) => {
    let w = 0;
    let h = 0;
    for (let i = a; i < b; i++) {
      w += watts[i]!;
      h += hr[i]!;
    }
    return h > 0 ? w / h : 0;
  };
  const r1 = ratio(0, half);
  const r2 = ratio(half, watts.length);
  if (r1 <= 0) return undefined;
  return Math.round(((r1 - r2) / r1) * 1000) / 10;
}
