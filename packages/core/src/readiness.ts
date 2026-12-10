// Readiness (report P1): green, amber or red from the signals the app has. The trials behind
// HRV-guided training compare morning RMSSD, as a rolling average, against a baseline band of
// mean ± 0.5 SD built over 3-4 weeks (Javaloyes 2019/2020; Vesterinen 2016; Manresa-Rocamora 2021
// meta-analysis: at least as good as fixed plans, fewer negative responders). Wellness and session
// RPE add what HRV misses (Haddad 2017: sRPE valid across 36 studies). Rising HRV is never read as
// "fresh" on its own: in functional overreaching HRV can rise while performance falls (Le Meur 2013).
// The trigger thresholds are design choices (graded weak in the report).

import { addDays, range } from "./dates";
import type { ReadinessLevel } from "./skeleton";

export interface WellnessDay {
  date: string;
  /** Morning RMSSD in ms. */
  hrv?: number | null;
  /** Intervals.icu 1-4 scales, where 3 and 4 are poor (high soreness, poor sleep, low mood...). */
  soreness?: number | null;
  fatigue?: number | null;
  stress?: number | null;
  mood?: number | null;
  motivation?: number | null;
  sleepQuality?: number | null;
}

export interface KeyOutcome {
  date: string;
  /** Execution score 0-100. */
  score?: number | null;
  rpe?: number | null;
  /** RPE a well-judged session of this kind should feel like. */
  expectedRpe?: number;
}

export interface ReadinessInput {
  today: string;
  wellness?: WellnessDay[];
  keys?: KeyOutcome[];
}

export interface Readiness {
  state: ReadinessLevel;
  /** Plain reasons, worst first. */
  reasons: string[];
  /** True when there's enough HRV history (3+ weeks) to judge it. */
  hrvBaseline: boolean;
  /** Mornings with HRV in the last 14 days, and the latest one: shows whether HRV is arriving. */
  hrvDays: number;
  lastHrv: string | null;
  /** Mornings with wellness answers in the last 7 days (check-in or Intervals.icu). */
  wellnessDays: number;
  /** Which signals today's state rests on. */
  signals: ("hrv" | "wellness" | "sessions")[];
}

const POOR = 3;
const fields = ["soreness", "fatigue", "stress", "mood", "motivation", "sleepQuality"] as const;

/** A day's wellness is poor when the average of its answers is 3 or worse, or any answer is 4. */
function poorDay(w: WellnessDay): boolean {
  const v = fields.map((f) => w[f]).filter((x): x is number => typeof x === "number" && x > 0);
  if (!v.length) return false;
  return v.some((x) => x >= 4) || v.reduce((t, x) => t + x, 0) / v.length >= POOR;
}

const failed = (k: KeyOutcome) => (typeof k.score === "number" && k.score < 60) || (typeof k.rpe === "number" && k.rpe >= (k.expectedRpe ?? 7) + 1.5);

export function assessReadiness(r: ReadinessInput): Readiness {
  const red: string[] = [];
  const amber: string[] = [];
  const byDate = new Map((r.wellness ?? []).map((w) => [w.date, w]));
  const last7 = range(addDays(r.today, -6), 7);

  // HRV: 7-day band check against a 3-4 week baseline (the week itself excluded).
  const base = range(addDays(r.today, -34), 28).map((d) => byDate.get(d)?.hrv).filter((x): x is number => typeof x === "number" && x > 0).map(Math.log);
  const hrvBaseline = base.length >= 14;
  if (hrvBaseline) {
    const mean = base.reduce((t, x) => t + x, 0) / base.length;
    const sd = Math.sqrt(base.reduce((t, x) => t + (x - mean) ** 2, 0) / base.length);
    const low = (d: string) => {
      const v = byDate.get(d)?.hrv;
      return typeof v === "number" && v > 0 && Math.log(v) < mean - 0.5 * sd;
    };
    const lowDays = last7.filter(low).length;
    if (lowDays >= 3) red.push(`HRV below your normal range on ${lowDays} of the last 7 days`);
    else if (low(r.today) || low(addDays(r.today, -1))) amber.push("HRV below your normal range this morning or yesterday");
  }

  // Wellness: poor on 3+ of the last 7 days is red; today or yesterday poor is amber.
  const poor = last7.filter((d) => byDate.has(d) && poorDay(byDate.get(d)!));
  if (poor.length >= 3) red.push(`Wellness poor on ${poor.length} of the last 7 days (sleep, soreness, mood, stress)`);
  else if (poor.some((d) => d >= addDays(r.today, -1))) amber.push("Wellness poor today or yesterday");
  const sore = byDate.get(r.today)?.soreness ?? byDate.get(addDays(r.today, -1))?.soreness;
  if (typeof sore === "number" && sore >= POOR && !amber.some((a) => a.startsWith("Wellness"))) amber.push("Legs sore");

  // Key sessions: two in a row failed or much harder than expected is red; the last one is amber.
  const keys = [...(r.keys ?? [])].filter((k) => k.date >= addDays(r.today, -14) && k.date < r.today).sort((a, b) => a.date.localeCompare(b.date));
  const lastTwo = keys.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every(failed)) red.push("The last two key sessions were missed or felt much harder than they should");
  else if (lastTwo.length && failed(lastTwo.at(-1)!)) amber.push("The last key session was missed or felt much harder than it should");

  // Red brings the unload forward; amber changes the day (a key session becomes easy riding).
  const state: ReadinessLevel = red.length ? "red" : amber.length ? "amber" : "green";
  const hrvDates = range(addDays(r.today, -13), 14).filter((d) => (byDate.get(d)?.hrv ?? 0) > 0);
  const wellnessDays = last7.filter((d) => { const w = byDate.get(d); return Boolean(w && fields.some((f) => typeof w[f] === "number" && w[f]! > 0)); }).length;
  const signals: Readiness["signals"] = [...(hrvBaseline ? ["hrv" as const] : []), ...(wellnessDays ? ["wellness" as const] : []), ...(keys.length ? ["sessions" as const] : [])];
  return { state, reasons: [...red, ...amber], hrvBaseline, hrvDays: hrvDates.length, lastHrv: hrvDates.at(-1) ?? null, wellnessDays, signals };
}
