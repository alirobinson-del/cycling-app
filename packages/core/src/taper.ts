// Races inside the season and the start of the A-race taper (platform comparison, gap 4).
//
// The block's own A race tapers through the skeleton: taper and race weeks, counted in days back
// from the race, with any leftover days starting part-way through the last loading week
// (skeleton.ts taperFrom). Other races get a mini-taper here, as TrainerRoad does for B events:
// the 3 days before a B race ride at about 70% of the time with nothing hard but openers the day
// before (report: B-race mini-taper 3-5 days at about -30%). A second A race that isn't the
// block's target gets 5 days at 60%. C races change nothing around them; the race itself counts
// as the day's key session (validator rule 3 and 7, planner key budget).
//
// Indoor days (the rider's call, for weather or time): the workout goes to the trainer in ERG.
// Intervals are the same indoors; long-ride and terrain formats aren't (rule 16).

import { addDays, range, weekStart } from "./dates";
import type { SkeletonWeek } from "./skeleton";
import type { TrainingEvent } from "./types";

export interface TaperWindow {
  /** First and last day of the window (both inclusive), all before the race. */
  from: string;
  to: string;
  /** The race it leads into (unknown for an A taper whose race isn't in the events list). */
  event?: string;
  name?: string;
  /** "A": the block's taper starting mid-week; "B": a mini-taper before another race. */
  kind: "A" | "B";
  /** Share of each day's available time the window may ride. */
  share: number;
  /** "taper": short taper sessions may sit here; "openers": nothing hard, openers the day before. */
  keys: "taper" | "openers";
}

export const B_TAPER = { days: 3, share: 0.7 };
export const SECOND_A_TAPER = { days: 5, share: 0.6 };

const raceWeekHolds = (sk: SkeletonWeek[], date: string) => sk.some((w) => w.type === "race" && w.start === weekStart(date));

/** The taper windows in force. Days inside the block's own taper and race weeks are left out
 * (those weeks carry their own volume cut, rule 10). */
export function taperWindows(sk: SkeletonWeek[], events: TrainingEvent[]): TaperWindow[] {
  const out: TaperWindow[] = [];
  const tapered = (d: string) => sk.some((w) => (w.type === "taper" || w.type === "race") && w.start === weekStart(d));
  for (const w of sk) {
    if (!w.taperFrom) continue;
    // The race this taper leads into: the first one in a race week after the taper starts.
    const race = events.filter((e) => e.kind === "race" && e.date > w.taperFrom! && raceWeekHolds(sk, e.date)).sort((a, b) => a.date.localeCompare(b.date))[0];
    out.push({ from: w.taperFrom, to: addDays(w.start, 6), ...(race ? { event: race.date, name: race.name } : {}), kind: "A", share: w.taperShare ?? 0.6, keys: "taper" });
  }
  for (const e of events) {
    if (e.kind !== "race" || e.priority === "C" || raceWeekHolds(sk, e.date)) continue;
    const t = e.priority === "A" ? SECOND_A_TAPER : B_TAPER;
    const days = range(addDays(e.date, -t.days), t.days).filter((d) => !tapered(d) && !out.some((x) => x.from <= d && d <= x.to));
    if (!days.length) continue;
    out.push({ from: days[0]!, to: days.at(-1)!, event: e.date, name: e.name, kind: "B", share: t.share, keys: "openers" });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

export const windowOn = (ws: TaperWindow[], date: string) => ws.find((w) => w.from <= date && date <= w.to);

/** Sessions that need the road: long-ride formats and rolling-terrain rides. */
export const OUTDOOR_ONLY = (id: string) => id.startsWith("long-ride") || id === "z2-rolling";

/** The default length of an indoor session when the rider switches a day indoors without
 * setting a time: an hour and a half on the trainer is about the dose of a longer road ride. */
export const INDOOR_DEFAULT_MIN = 90;
