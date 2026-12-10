// Non-bike training: the rider's planned pattern (gym, runs, swims...) through the season, and the
// sessions Intervals.icu synced. The planner only needs dates and how hard each is on the legs
// (legLoadOf); this turns the rider's settings and synced activities into that.

const dowOf = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon 0
import type { ActivityKind, GymDay, LegLoad } from "./types";

/** One line of the rider's non-bike routine: a weekday (or a single date), optionally only for
 * part of the season, so winter heavy-legs can give way to spring maintenance strength. */
export interface TrainingPattern {
  weekday?: number; // 0 = Monday
  date?: string; // a one-off instead of a weekday
  kind: ActivityKind;
  legLoad: LegLoad;
  time: "morning" | "evening";
  minutes?: number;
  label?: string;
  from?: string;
  until?: string;
}

export const KIND_NAMES: Record<ActivityKind, string> = { strength: "Gym", run: "Run", swim: "Swim", hike: "Hike", other: "Other" };
export const LEG_LOAD_NAMES: Record<LegLoad, string> = { heavy: "Heavy legs", moderate: "Moderate legs", light: "Light on legs" };

/** Whether a pattern applies on a date (its weekday or date, inside its season). */
export function patternOn(p: TrainingPattern, date: string): boolean {
  if (p.from && date < p.from) return false;
  if (p.until && date > p.until) return false;
  return p.date ? p.date === date : p.weekday === dowOf(date);
}

/** The planned sessions on each of the dates. */
export function expandPatterns(patterns: TrainingPattern[], dates: string[]): GymDay[] {
  return dates.flatMap((date) =>
    patterns.filter((p) => patternOn(p, date)).map((p) => ({
      date,
      type: p.kind === "strength" ? (p.legLoad === "light" ? "upper_body" : "heavy_legs") : "other",
      kind: p.kind,
      legLoad: p.legLoad,
      time: p.time,
      ...(p.minutes ? { minutes: p.minutes } : {}),
      ...(p.label ? { label: p.label } : {}),
    }) satisfies GymDay),
  );
}

/** Intervals.icu sport types that aren't riding. */
export function kindOfSport(sport: string): ActivityKind | null {
  if (/Ride|Cycl/i.test(sport)) return null;
  if (/Weight|Strength|Crossfit|Workout|HIIT/i.test(sport)) return "strength";
  if (/Run/i.test(sport)) return "run";
  if (/Swim/i.test(sport)) return "swim";
  if (/Hike|Walk/i.test(sport)) return "hike";
  return "other";
}

/** How a synced session hit the legs: the rider's own tag wins, then the planned session it
 * matches that day, then a default by sport, length and effort (an unplanned gym session or a
 * run is moderate, a long or very hard one heavy). */
export function syncedLegLoad(kind: ActivityKind, minutes: number, rpe: number | undefined, planned?: LegLoad, tagged?: LegLoad): LegLoad {
  if (tagged) return tagged;
  if (planned && kind === "strength") return planned;
  if (kind === "strength") return rpe !== undefined && rpe >= 8 ? "heavy" : "moderate";
  if (kind === "run") return minutes >= 75 || (rpe !== undefined && rpe >= 8) ? "heavy" : minutes >= 25 ? "moderate" : "light";
  if (kind === "hike") return minutes >= 180 ? "moderate" : "light";
  return "light";
}

/** Training load of a non-bike session in TSS-like points: Intervals.icu's own figure when it has
 * one, else session RPE × minutes (Foster 2001) scaled so an hour at RPE 6 is about 60. */
export function crossTrainingLoad(minutes: number, rpe: number | undefined, intervalsLoad?: number | null): number {
  if (typeof intervalsLoad === "number" && intervalsLoad > 0) return intervalsLoad;
  return Math.round((minutes * (rpe ?? 5)) / 6);
}
