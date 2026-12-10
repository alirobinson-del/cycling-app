// Fitness model (platform comparison, gap 2): an FTP estimate that can go down as well as up, the
// critical-power pair (CP, W′) from the outdoor power curve, and durability from long rides.
//
// Sources: the 2-parameter work-time model W = CP·t + W′ on 3-20 min maximal efforts (Monod &
// Scherrer 1965; Jones 2010; Vanhatalo 2011). CP sits a few per cent above FTP/MLSS (Mattioni
// Maturana 2018; Jeffries 2019), so FTP is taken as about 95% of CP, as it is 95% of a 20-min best.
// Durability: power after a fixed amount of work (Maunder 2021; Spragg 2023).
//
// Outdoor riding is rarely maximal, so low numbers alone never lower FTP: a lower estimate counts
// only when key sessions at the current targets are also going badly, and never while readiness
// is red (fatigue, not lost fitness). Missing maximal efforts make the estimate "stale" instead.

import type { ReadinessLevel } from "./skeleton";

export type PowerCurve = Record<number, number | null | undefined>;

export interface CpFit {
  cp: number;
  /** W′ in joules. */
  wPrime: number;
  r2: number;
  points: number[];
}

/** Fit CP and W′ to the maximal efforts between 3 and 20 minutes (linear work-time model). */
export function fitCriticalPower(curve: PowerCurve): CpFit | null {
  const pts = Object.entries(curve)
    .map(([s, w]) => [Number(s), Number(w ?? 0)] as const)
    .filter(([s, w]) => s >= 180 && s <= 1200 && w > 0)
    .sort((a, b) => a[0] - b[0]);
  if (pts.length < 3 || pts.at(-1)![0] - pts[0]![0] < 600) return null;
  const xs = pts.map(([s]) => s);
  const ys = pts.map(([s, w]) => s * w);
  const n = xs.length;
  const mx = xs.reduce((t, x) => t + x, 0) / n;
  const my = ys.reduce((t, y) => t + y, 0) / n;
  const sxx = xs.reduce((t, x) => t + (x - mx) ** 2, 0);
  const sxy = xs.reduce((t, x, i) => t + (x - mx) * (ys[i]! - my), 0);
  const cp = sxy / sxx;
  const wPrime = my - cp * mx;
  const ssTot = ys.reduce((t, y) => t + (y - my) ** 2, 0);
  const ssRes = ys.reduce((t, y, i) => t + (y - (cp * xs[i]! + wPrime)) ** 2, 0);
  const r2 = ssTot ? 1 - ssRes / ssTot : 0;
  // Efforts that weren't all-out give a W′ outside the physiological range, or a poor fit.
  if (!(cp > 50) || wPrime < 5000 || wPrime > 60000 || r2 < 0.98) return null;
  return { cp: Math.round(cp), wPrime: Math.round(wPrime), r2: Math.round(r2 * 1000) / 1000, points: xs };
}

export interface KeyResult {
  date: string;
  system: string;
  score?: number | null;
  rpe?: number | null;
  expectedRpe?: number;
}

export interface FitnessInput {
  today: string;
  ftp: number;
  /** Best power by duration over the last 42 days and the last 90 days (outdoor, power meter). */
  curve42: PowerCurve;
  curve90?: PowerCurve;
  /** Durability from long rides in the last 42 days (RideFacts.durability). */
  durability?: { date: string; best5: number; best20?: number; afterKj: number }[];
  /** Threshold, VO2 and race-pace key sessions in the last 28 days. */
  keys?: KeyResult[];
  readiness?: ReadinessLevel;
}

export type FitnessDirection = "up" | "down" | "hold" | "stale";

export interface Fitness {
  at: string;
  ftp: number;
  /** Best evidence for FTP from the last 42 days (null when there's no near-maximal effort). */
  ftpEstimate: number | null;
  /** Where it came from: 95% of the 20-min best, the 60-min best, or 95% of CP. */
  sources: { best20?: number; best60?: number; cp?: number };
  cp: number | null;
  wPrime: number | null;
  /** Best 20 min (or 5 min) after the durability work, as a share of the fresh best. */
  durability: { pct: number; over: 5 | 20; afterKj: number; watts: number; date: string } | null;
  direction: FitnessDirection;
  /** FTP to propose when direction is up or down. */
  suggest: number | null;
  /** Plain reasons for the direction. */
  evidence: string[];
}

const failed = (k: KeyResult) => (typeof k.score === "number" && k.score < 70) || (typeof k.rpe === "number" && k.rpe >= (k.expectedRpe ?? 7) + 1.5);

export function estimateFitness(f: FitnessInput): Fitness {
  const best20 = Number(f.curve42[1200] ?? 0);
  const best60 = Number(f.curve42[3600] ?? 0);
  // A clean fit to efforts that weren't all-out still gives a number; only one near the current
  // FTP (CP at least 90% of it) describes fitness. The 90-day curve stands in when 6 weeks has none.
  const plausible = (c: CpFit | null) => (c && c.cp >= f.ftp * 0.9 ? c : null);
  const fit = plausible(fitCriticalPower(f.curve42)) ?? (f.curve90 ? plausible(fitCriticalPower(f.curve90)) : null);
  const sources: Fitness["sources"] = {};
  if (best20 > 0) sources.best20 = Math.round(best20 * 0.95);
  if (best60 > 0) sources.best60 = Math.round(best60);
  if (fit) sources.cp = Math.round(fit.cp * 0.95);
  // Outdoor efforts are mostly below maximal, so the highest source is the best evidence.
  const vals = Object.values(sources);
  const estimate = vals.length ? Math.max(...vals) : null;
  // Only an effort near threshold says anything about FTP.
  const meaningful = estimate !== null && estimate >= f.ftp * 0.85 ? estimate : null;

  // Durability: the best late effort in a long ride against the fresh best of the same length.
  let durability: Fitness["durability"] = null;
  const fresh20 = best20;
  const fresh5 = Number(f.curve42[300] ?? 0);
  for (const d of f.durability ?? []) {
    const c = d.best20 && fresh20 ? { pct: d.best20 / fresh20, over: 20 as const, watts: d.best20 } : d.best5 && fresh5 ? { pct: d.best5 / fresh5, over: 5 as const, watts: d.best5 } : null;
    if (!c) continue;
    // Prefer 20-min evidence, then the highest share (the best the rider has shown).
    if (!durability || (c.over > durability.over) || (c.over === durability.over && c.pct > durability.pct / 100)) {
      durability = { pct: Math.round(Math.min(1, c.pct) * 100), over: c.over, afterKj: d.afterKj, watts: c.watts, date: d.date };
    }
  }

  const keys = [...(f.keys ?? [])].sort((a, b) => a.date.localeCompare(b.date)).slice(-4);
  const failing = keys.filter(failed).length;
  const evidence: string[] = [];
  let direction: FitnessDirection = "hold";
  let suggest: number | null = null;

  if (meaningful !== null && meaningful >= f.ftp * 1.02) {
    direction = "up";
    suggest = meaningful;
    evidence.push(`Your efforts in the last 6 weeks point to ${meaningful} W (${describeSource(sources, meaningful)})`);
  } else if (f.readiness === "red") {
    evidence.push("Readiness is low, so tired legs aren't read as lost fitness");
  } else if (keys.length >= 3 && failing >= 2 && (meaningful === null || meaningful <= f.ftp * 0.97)) {
    // Key sessions at today's targets keep going badly, and no recent effort shows the FTP.
    direction = "down";
    const floor = Math.round(f.ftp * 0.95);
    suggest = meaningful !== null ? Math.max(floor, meaningful) : Math.round(f.ftp * 0.97);
    evidence.push(`${failing} of your last ${keys.length} key sessions were missed or felt much harder than they should`);
    evidence.push(meaningful !== null ? `your best recent efforts point to ${meaningful} W` : "no effort in the last 6 weeks shows your current FTP");
  } else if (meaningful === null) {
    direction = "stale";
    evidence.push("No near-maximal 20-minute effort in the last 6 weeks: a test, or a hard 20 minutes, would confirm your FTP");
  } else {
    evidence.push(`Recent efforts support ${f.ftp} W (best evidence ${meaningful} W)`);
  }

  return {
    at: f.today,
    ftp: f.ftp,
    ftpEstimate: meaningful,
    sources,
    cp: fit?.cp ?? null,
    wPrime: fit?.wPrime ?? null,
    durability,
    direction,
    suggest,
    evidence,
  };
}

function describeSource(s: Fitness["sources"], v: number): string {
  if (s.cp === v) return "95% of your critical power";
  if (s.best60 === v) return "your best hour";
  return "95% of your best 20 minutes";
}
