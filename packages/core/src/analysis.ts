// Post-ride analysis (spec 4.3): match planned reps to laps or detected efforts, score
// execution, compute decoupling and bests, and flag implausible data. Pure function.

import { estimateTss } from "./workout";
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
  /** Session score 0-10 and its parts (see scoreSession). */
  sessionScore?: number;
  scoreParts?: { efforts?: number; intensity: number; load: number };
  scoreNote?: string;
  /** Actual and planned minutes by band (easy <76%, tempo 76-90, threshold 91-105, hard >105 %FTP). */
  bandMinutes?: { actual: number[]; planned: number[] };
  /** Set on an extra ride that day (commute, easy spin, the other half of a split ride). */
  extraTo?: string | null;
  /** Durability: best 5 and 20 min after the first afterKj of work (fitness.ts), on long rides. */
  durability?: { afterKj: number; best5: number; best20?: number };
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

export function analyseRide(streams: RideStreams, plan: Workout | null, rider: RiderLimits, opts: { isKey?: boolean } = {}): RideFacts {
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
  // Durability (Maunder 2021; Spragg 2023): what's left after the work of about 1.5 h at FTP.
  if (!flags.includes("power_spike")) {
    const d = durabilityOf(clean, rider.ftp);
    if (d) facts.durability = d;
  }

  if (!plan) return facts;
  const steps = workSteps(plan);
  facts.plannedReps = steps.length;
  if (steps.length === 0) {
    facts.decouplingPct = decoupling(clean, streams.heartrate);
    scoreSession(facts, plan, clean, rider.ftp, 0, opts.isKey);
    return facts;
  }

  // 1. Laps first: a lap close to the step's length and powerful enough, in sequence.
  const used = new Uint8Array(n);
  const mark = (a: number, b: number) => { for (let i = Math.max(0, a); i < Math.min(n, b); i++) used[i] = 1; };
  const found: ({ startS: number; endS: number; by: "lap" | "auto" } | null)[] = steps.map(() => null);
  const laps = [...(streams.laps ?? [])].sort((a, b) => a.startS - b.startS);
  let lapCursor = 0;
  steps.forEach((st, si) => {
    for (let li = lapCursor; li < laps.length; li++) {
      const lap = laps[li]!;
      const len = lap.endS - lap.startS;
      if (Math.abs(len - st.durationS) <= 0.25 * st.durationS && mean(p, lap.startS, Math.min(lap.endS, n)) >= 0.85 * (st.lowPct / 100) * rider.ftp) {
        found[si] = { startS: lap.startS, endS: Math.min(lap.endS, n), by: "lap" };
        mark(lap.startS, lap.endS);
        lapCursor = li + 1;
        break;
      }
    }
  });

  // 2. Everything else: the best matching effort anywhere in the ride, hardest steps first,
  // never overlapping another effort. Outdoors, efforts happen when the road allows, not on the
  // workout file's clock (29 Nov: sprints ridden after 1 h 40 were missed by a timeline search).
  const order = steps.map((_, i) => i).filter((i) => !found[i]).sort((a, b) => steps[b]!.highPct - steps[a]!.highPct || steps[b]!.durationS - steps[a]!.durationS);
  // The planned gap either side of each step: the exclusion margin around a matched effort is
  // never wider than that, so back-to-back steps (over-unders, 30/15s, hard starts) still fit.
  const gaps = steps.map((st, i) => {
    const prev = steps[i - 1];
    const next = steps[i + 1];
    const before = prev ? Math.max(0, st.plannedStartS - (prev.plannedStartS + prev.durationS)) : 60;
    const after = next ? Math.max(0, next.plannedStartS - (st.plannedStartS + st.durationS)) : 60;
    return { before: Math.min(60, before), after: Math.min(60, after) };
  });
  for (const si of order) {
    const st = steps[si]!;
    const dur = st.durationS;
    if (dur > n) continue;
    const lowT = (st.lowPct / 100) * rider.ftp * (dur < 30 ? 0.95 : 0.97);
    const highT = (st.highPct / 100) * rider.ftp * (dur < 30 ? 2 : 1.03);
    const u = prefix(Array.from(used));
    // The window closest to the target band (in range beats harder beats easier), not simply the
    // hardest: an unrelated climb shouldn't take the place of an on-target rep.
    let bestStart = -1;
    let bestDist = Infinity;
    let bestAvg = 0;
    for (let t = 0; t + dur <= n; t++) {
      if (u[t + dur]! - u[t]! > 0) continue;
      const a = mean(p, t, t + dur);
      const dist = a < lowT ? lowT - a : a > highT ? (a - highT) * 0.5 : 0;
      if (dist < bestDist || (dist === bestDist && a > bestAvg)) {
        bestDist = dist;
        bestAvg = a;
        bestStart = t;
      }
    }
    // Must look like the effort was attempted: 80% of the bottom of the target (70% for sprints,
    // whose target is a peak rather than an average).
    if (bestStart >= 0 && bestAvg >= (dur < 30 ? 0.7 : 0.8) * (st.lowPct / 100) * rider.ftp) {
      found[si] = { startS: bestStart, endS: bestStart + dur, by: "auto" };
      mark(bestStart - gaps[si]!.before, bestStart + dur + gaps[si]!.after);
    }
  }

  const matched = steps.map((st, si) => ({ st, m: found[si] })).filter((x): x is { st: (typeof steps)[number]; m: { startS: number; endS: number; by: "lap" | "auto" } } => x.m !== null).sort((a, b) => a.m.startS - b.m.startS);
  for (const { st, m } of matched) {
    const lowW = (st.lowPct / 100) * rider.ftp;
    const highW = (st.highPct / 100) * rider.ftp;
    // A brief freewheel inside a long rep (a junction, lights) isn't a failed rep: judge the
    // pedalling seconds when coasting is under 15% of the rep.
    let zeros = 0;
    for (let i = m.startS; i < m.endS; i++) if (clean[i]! === 0) zeros++;
    const span = m.endS - m.startS;
    const avg = zeros > 0 && zeros <= 0.15 * span ? (mean(p, m.startS, m.endS) * span) / (span - zeros) : mean(p, m.startS, m.endS);
    const peak3 = peakIn(p, m.startS, m.endS, Math.min(3, m.endS - m.startS));
    // Pacing rule by rep length (spec 4.3): sprints judged on 3 s peak, others on average
    // with ±3% tolerance for reps of 4 minutes or more.
    const tol = st.durationS >= 240 ? 0.03 : 0.05;
    const inRange = st.durationS < 30 ? peak3 >= lowW * (1 - tol) : avg >= lowW * (1 - tol) && avg <= highW * (1 + tol);
    facts.reps.push({ index: st.index, targetLowW: Math.round(lowW), targetHighW: Math.round(highW), durationS: m.endS - m.startS, startS: m.startS, avgW: Math.round(avg), peak3sW: Math.round(peak3), inRange, matchedBy: m.by });
  }
  if (matched.some((x) => x.m.by === "auto")) flags.push("auto_matched");
  if (facts.reps.length < steps.length) flags.push("incomplete");
  if (facts.reps.length > 0) {
    const avgs = facts.reps.map((r) => r.avgW);
    const m = avgs.reduce((a, b) => a + b, 0) / avgs.length;
    const sd = Math.sqrt(avgs.reduce((a, b) => a + (b - m) ** 2, 0) / avgs.length);
    facts.repCv = m > 0 ? sd / m : 0;
  }
  scoreSession(facts, plan, clean, rider.ftp, steps.length, opts.isKey);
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

// ---------- Session score (0-10) ----------
// No validated compliance index exists, so the score combines the three things coaching tools
// and the literature compare: efforts completed (interval completion, as TrainerRoad), time in
// zones against the plan (as JOIN), and load against the plan (TrainingPeaks: within +/-20% of
// planned TSS is on plan). RPE is shown alongside, not scored. The 0-100 executionScore is the
// same score x10, so progression and the "failed key session" check use it unchanged.

const bandOf = (pct: number) => (pct >= 106 ? 3 : pct >= 91 ? 2 : pct >= 76 ? 1 : 0);

function plannedBands(w: Workout): number[] {
  const m = [0, 0, 0, 0];
  for (const b of w.blocks) for (const s of b.steps) m[bandOf((s.lowPct + s.highPct) / 2)]! += (b.repeat * s.durationS) / 60;
  return m;
}

/** Normalised power from 30 s rolling averages (Coggan), for the ride's TSS. */
function rideTss(watts: number[], ftp: number): number {
  if (watts.length < 30 || ftp <= 0) return 0;
  const p = prefix(watts);
  let sum4 = 0;
  for (let i = 30; i <= watts.length; i++) sum4 += ((p[i]! - p[i - 30]!) / 30) ** 4;
  const np = (sum4 / (watts.length - 29)) ** 0.25;
  return (watts.length / 3600) * (np / ftp) ** 2 * 100;
}

export function scoreSession(facts: RideFacts, plan: Workout | null, watts: number[], ftp: number, workCount: number, isKey?: boolean): void {
  if (!plan || !facts.hasPower || watts.length === 0) return;
  // Bands are counted on 30 s rolling power: second-by-second spikes (a rise, a junction) aren't
  // "harder than planned" riding.
  const actual = [0, 0, 0, 0];
  const pw = prefix(watts);
  for (let i = 0; i < watts.length; i++) {
    const a = Math.max(0, i - 29);
    actual[bandOf((100 * ((pw[i + 1]! - pw[a]!) / (i + 1 - a))) / ftp)]! += 1 / 60;
  }
  const planned = plannedBands(plan);
  const plannedMin = planned.reduce((a, b) => a + b, 0);
  facts.bandMinutes = { actual: actual.map((x) => Math.round(x)), planned: planned.map((x) => Math.round(x)) };

  // Efforts: on target = 1; a real attempt just off target (90% of the floor or better) = 0.5;
  // anything weaker matched by the search earns nothing (an ordinary surge isn't a sprint).
  const credit = (r: RepResult) => (r.inRange ? 1 : (r.durationS < 30 ? r.peak3sW : r.avgW) >= 0.9 * r.targetLowW ? 0.5 : 0);
  const efforts = workCount > 0 ? (10 * facts.reps.reduce((t, r) => t + credit(r), 0)) / workCount : undefined;

  // Intensity: the planned hard minutes ridden at least that hard, and not much more hard riding
  // than planned (coasting and easy riding are never penalised).
  const pHard = planned[1]! + planned[2]! + planned[3]!;
  // Minutes ridden at least as hard as the easiest planned hard band, with 3% leeway at the edge
  // (a step planned at 72-80% sits right on the 76% tempo line).
  const lowest = planned.findIndex((m, i) => i > 0 && m > 0);
  const floorPct = [0, 76, 91, 106][Math.max(0, lowest)]! - 3;
  let aTargeted = 0;
  if (lowest > 0) for (let i = 0; i < watts.length; i++) {
    const a = Math.max(0, i - 29);
    if ((100 * ((pw[i + 1]! - pw[a]!) / (i + 1 - a))) / ftp >= floorPct) aTargeted += 1 / 60;
  }
  const aHard = actual[1]! + actual[2]! + actual[3]!;
  const excessFrac = Math.max(0, aHard - pHard * 1.2 - 3) / Math.max(30, plannedMin, watts.length / 60);
  const restraint = 1 - Math.min(1, excessFrac * 1.5);
  const hit = pHard > 0 ? Math.min(1, aTargeted / pHard) : 1;
  const intensity = 10 * (pHard >= 5 ? 0.7 * hit + 0.3 * restraint : restraint);

  // Load: within +/-20% of planned TSS scores full marks, tapering outside it.
  const pTss = estimateTss(plan);
  const r = pTss > 0 ? rideTss(watts, ftp) / pTss : 1;
  // Load above plan because the ride was longer costs less than load from riding harder.
  const perMinute = r / Math.max(1, watts.length / 60 / Math.max(1, plannedMin));
  const over = 12.5 * Math.max(0, perMinute - 1.2) + 4 * Math.max(0, r - Math.max(1.2, perMinute));
  const load = Math.max(0, Math.min(10, r < 0.8 ? 10 - (0.8 - r) * 20 : 10 - over));

  // Weights by kind of session: key sessions are mostly about the efforts; endurance mostly
  // about riding easy for the time.
  // Key sessions (from the library, so a sprint session with few hard minutes is still key)
  // are weighted on their efforts; endurance rides on riding easy for the planned time.
  const kind = workCount === 0 ? "endurance" : (isKey ?? pHard >= 5) ? "key" : "touches";
  const timeDone = Math.min(1, watts.length / 60 / Math.max(1, 0.8 * plannedMin)); // 80% of the time counts as all of it
  const score =
    kind === "key" ? 0.5 * efforts! + 0.3 * intensity + 0.2 * load : (kind === "touches" ? 0.25 * efforts! + 0.5 * intensity + 0.25 * load : 0.65 * intensity + 0.35 * load) * timeDone;
  facts.sessionScore = Math.round(score * 10) / 10;
  facts.executionScore = Math.round(score * 10);
  facts.scoreParts = { ...(efforts !== undefined ? { efforts: Math.round(efforts * 10) / 10 } : {}), intensity: Math.round(intensity * 10) / 10, load: Math.round(load * 10) / 10 };

  // One sentence on what moved the score.
  const notes: string[] = [];
  if (efforts !== undefined) notes.push(`${facts.reps.filter((x) => x.inRange).length} of ${workCount} efforts on target`);
  if (restraint < 0.85) notes.push(`${Math.round(aHard - pHard)} min harder than planned`);
  if (pHard > 5 && hit < 0.85) notes.push(`${Math.round(aTargeted)} of ${Math.round(pHard)} planned hard minutes`);
  if (kind !== "key" && timeDone < 0.9) notes.push(`${Math.round(watts.length / 60)} of ${Math.round(plannedMin)} planned minutes`);
  if (r > 1.2) notes.push(`load ${Math.round(r * 100)}% of plan`);
  else if (r < 0.8) notes.push(`load ${Math.round(r * 100)}% of plan`);
  facts.scoreNote = notes.join("; ") || "as planned";
}

/** Work done before the durability window opens: about 1.5 h at FTP (5.4 kJ per watt of FTP),
 * which is near the 20-25 kJ/kg the durability studies use for a rider of this size. */
export const durabilityKj = (ftp: number) => Math.round(ftp * 5.4);

/** Best 5 and 20 min after the first durabilityKj(ftp) of work, if at least 5 min remain. */
export function durabilityOf(watts: number[], ftp: number): { afterKj: number; best5: number; best20?: number } | null {
  const afterKj = durabilityKj(ftp);
  let joules = 0;
  let start = -1;
  for (let i = 0; i < watts.length; i++) {
    joules += watts[i] ?? 0;
    if (joules >= afterKj * 1000) { start = i + 1; break; }
  }
  if (start < 0 || watts.length - start < 300) return null;
  const p = prefix(watts.slice(start));
  const best5 = Math.round(bestOver(p, 300));
  const best20 = Math.round(bestOver(p, 1200));
  return { afterKj, best5, ...(best20 > 0 ? { best20 } : {}) };
}
