// Rider types and approach: what the plan may ask of this rider. The type is how much training they
// can take (set from what they really ride); the approach is how fast they want to build. Free time
// stays the ceiling: hours grow towards it from recent riding instead of starting there. The numbers
// are coaching judgement (TrainingPeaks calls 3 points of fitness a week or fewer low risk for a
// rider at 45 or below, 4-6 moderate); nobody has proven exact thresholds. A rider who hasn't
// chosen a type is planned as before.

import { addDays, range, weekStart } from "./dates";
import { DEFAULT_LEVELS, type Levels } from "./progression";
import { type ReturnRamp, stageMinutes } from "./returning";
import type { SkeletonWeek } from "./skeleton";

export const RIDER_TYPES = ["new", "regular", "committed", "racer"] as const;
export type RiderType = (typeof RIDER_TYPES)[number];
export const APPROACHES = ["gentle", "balanced", "push"] as const;
export type Approach = (typeof APPROACHES)[number];
export interface RiderStyle { type: RiderType; approach: Approach }

export const isRiderType = (x: unknown): x is RiderType => RIDER_TYPES.includes(x as RiderType);
export const isApproach = (x: unknown): x is Approach => APPROACHES.includes(x as Approach);

export const RIDER_TYPE_TEXT: Record<RiderType, { name: string; who: string; plan: string }> = {
  new: { name: "New to training", who: "Under 3 hours most weeks, or just starting", plan: "Mostly easy riding, with up to 1 short hard session a week" },
  regular: { name: "Regular", who: "3 to 6 hours most weeks", plan: "1 to 2 hard sessions a week, starting with shorter threshold work" },
  committed: { name: "Committed", who: "6 to 12 hours most weeks, used to structured sessions", plan: "2 hard sessions a week, sometimes 3" },
  racer: { name: "Racer", who: "12 hours or more, or racing regularly", plan: "2 to 3 hard sessions a week, longer and harder from the start" },
};
export const APPROACH_TEXT: Record<Approach, { name: string; what: string }> = {
  gentle: { name: "Gentle", what: "Builds slowly. Good after injury, or with poor sleep or a busy life." },
  balanced: { name: "Balanced", what: "The usual choice." },
  push: { name: "Push", what: "Builds faster, for when you're fresh and recovering well." },
};

/** Most fitness (CTL) the plan may add in a loading week. */
const RISE: Record<RiderType, Record<Approach, number>> = {
  new: { gentle: 2, balanced: 2.5, push: 3 },
  regular: { gentle: 3, balanced: 3.5, push: 4 },
  committed: { gentle: 4, balanced: 5, push: 6 },
  racer: { gentle: 6, balanced: 7, push: 8 },
};
export const maxRise = (s: RiderStyle) => RISE[s.type][s.approach];

/** Growth in hours per loading week, and the least it adds (small weeks need a step they can feel). */
const GROWTH: Record<Approach, number> = { gentle: 0.05, balanced: 0.08, push: 0.1 };
const STEP: Record<Approach, number> = { gentle: 0.25, balanced: 0.35, push: 0.5 };
/** Hours a week the plan never starts below (if there's time for them). */
const FLOOR: Record<RiderType, number> = { new: 2, regular: 3, committed: 4, racer: 5 };
const LOADING = ["base", "build", "specialty"];
/** Load of a typical planned hour, hard sessions included. */
const TSS_PER_HOUR = 52;
/** How far a week moves fitness towards its daily load (42-day average). */
const WEEK_K = 1 - (1 - 1 / 42) ** 7;

/** Where progression starts, before any session has been scored. */
export function startLevels(type?: RiderType | null): Levels {
  if (type === "new") return { endurance: 2, tempo: 2, threshold: 2, vo2: 2, anaerobic: 2, sprint: 2 };
  if (type === "regular") return { endurance: 4, tempo: 3.5, threshold: 3.5, vo2: 3, anaerobic: 3, sprint: 3 };
  if (type === "racer") return { endurance: 7.5, tempo: 6.5, threshold: 6.5, vo2: 6, anaerobic: 6, sprint: 6 };
  return { ...DEFAULT_LEVELS };
}

/** The type that matches what someone rides. `hours` is a typical good week. */
export function suggestRiderType(hours: number, wattsPerKg?: number): RiderType {
  if (hours >= 12 || (hours >= 9 && (wattsPerKg ?? 0) >= 4.2)) return "racer";
  if (hours >= 6) return "committed";
  return hours >= 3 ? "regular" : "new";
}

/** A typical good week: the mean of the better half of the weeks given (hours), so a holiday or an
 * injury doesn't make a trained rider look like a beginner. */
export function typicalHours(weeks: number[]): number {
  const top = [...weeks].sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(weeks.length / 2)));
  return top.reduce((t, x) => t + x, 0) / top.length;
}

/** Hours a week the rider is used to now, from the six weeks before `monday`. Two good weeks in the
 * last four set it, so an easier week doesn't drag it down and one big week can't drag it far up. */
export function recentHours(history: { date: string; minutes: number }[], monday: string): number {
  const by = new Map(history.map((h) => [h.date, h.minutes]));
  const weeks = [1, 2, 3, 4, 5, 6].map((k) => range(addDays(monday, -7 * k), 7).reduce((t, d) => t + (by.get(d) ?? 0), 0) / 60);
  const two = [...weeks.slice(0, 4)].sort((a, b) => b - a);
  const mean = (two[0]! + two[1]!) / 2;
  return Math.max(mean, Math.min(weeks[0]!, mean * 1.3), 0.6 * Math.max(...weeks));
}

export interface HoursInput {
  style: RiderStyle;
  today: string;
  history: { date: string; minutes: number; tss: number }[];
  ctl: number;
  ramp: ReturnRamp | null;
  /** This week's figure as last worked out, kept unless it has really changed. */
  prior?: number | undefined;
}

/** Target hours for this week and every week after it, by Monday. `sk` is already fitted to the
 * rider's time (fitToAvailability), which is the most any week may hold. */
export function buildHours(sk: SkeletonWeek[], x: HoursInput): Record<string, number> {
  const monday = weekStart(x.today);
  const quarter = (h: number) => Math.round(h * 4) / 4;
  const full = (w: SkeletonWeek) => w.fullHours ?? w.targetHours;
  // Fitness as the week began, so the week's hours don't drift as it is ridden.
  const tss = new Map(x.history.map((h) => [h.date, h.tss]));
  let ctl = x.ctl;
  for (const d of range(monday, 7).filter((d) => d < x.today).reverse()) ctl = Math.max(0, (ctl - (tss.get(d) ?? 0) / 42) / (1 - 1 / 42));
  const back = x.ramp ? stageMinutes(x.ramp, x.ramp.stages.length - 1, sk) / 60 : 0;
  let last = Math.max(FLOOR[x.style.type], recentHours(x.history, monday), back);
  const out: Record<string, number> = {};
  for (const w of sk.filter((w) => w.start >= monday)) {
    const block = sk.filter((v) => (v.blockNo ?? 1) === (w.blockNo ?? 1) && LOADING.includes(v.type)).map((v) => v.recommendedHours ?? v.targetHours);
    const share = (w.recommendedHours ?? w.targetHours) / Math.max(1, ...block);
    let h: number;
    if (LOADING.includes(w.type)) {
      if (x.ramp && w.start <= x.ramp.until) h = last; // the return sets its own, lower limits (rule 17)
      else {
        const grown = Math.max(last * (1 + GROWTH[x.style.approach]), last + STEP[x.style.approach]);
        const room = (7 * (ctl + (0.9 * maxRise(x.style)) / WEEK_K)) / TSS_PER_HOUR;
        h = Math.max(FLOOR[x.style.type], Math.min(grown, Math.max(room, last * 0.9)));
      }
      h = quarter(Math.min(h, full(w)));
      if (w.start === monday && x.prior !== undefined && Math.abs(x.prior - h) <= 0.75) h = Math.min(x.prior, full(w));
      // A week short of time doesn't undo what the rider has built.
      if (h < full(w)) last = h;
      else last = Math.max(last, h);
    } else if (w.type === "recovery") h = quarter(Math.min(full(w), last * (w.unload === "triggered" ? 0.6 : 0.65)));
    else h = quarter(Math.min(w.targetHours, last * share)); // taper and race weeks
    out[w.start] = h;
    ctl += WEEK_K * ((h * TSS_PER_HOUR) / 7 - ctl);
  }
  return out;
}

/** The block as this type of rider gets it: hours, hard sessions, their kind and the long ride. */
export function shapeWeeks(sk: SkeletonWeek[], style: RiderStyle | null | undefined, hours: Record<string, number> | null | undefined): SkeletonWeek[] {
  if (!style) return sk;
  const { type, approach } = style;
  return sk.map((w) => {
    const rest = { ...w };
    delete rest.easyVolume; // easier weeks are shorter instead
    const fullHours = w.fullHours ?? w.targetHours;
    const targetHours = Math.min(fullHours, hours?.[w.start] ?? (w.type === "recovery" ? w.targetHours * 0.65 : w.targetHours));
    const loading = LOADING.includes(w.type);
    const keys = !loading
      ? type === "new" ? (w.type === "taper" ? 1 : 0) : w.keyDefault
      : type === "new" ? (w.type === "base" && w.weekNo <= 2 && (w.blockNo ?? 1) === 1 ? 0 : 1)
        : type === "regular" ? (w.type === "base" && approach !== "push" ? 1 : 2)
          : approach === "gentle" ? Math.min(2, w.keyDefault)
            : type === "racer" && w.type === "specialty" && w.weekNo % 2 === 0 ? 3 : w.keyDefault;
    const longRideMin = w.longRideMin === undefined ? undefined : Math.min(w.longRideMin, Math.max(60, Math.floor((targetHours * 60 * 0.4) / 15) * 15));
    return {
      ...rest,
      fullHours,
      targetHours,
      keyDefault: keys,
      keyMax: type === "new" ? 1 : type === "regular" ? 2 : 3,
      ...(type === "new" || (type === "regular" && w.type === "base") ? { thresholdOnly: true } : {}),
      ...(longRideMin !== undefined ? { longRideMin } : {}),
    };
  });
}
