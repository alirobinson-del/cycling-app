// Deterministic planner (spec 4.5 step 3, "default week"). Used when Claude is unavailable
// or its plan fails validation 3 times, and to show a plan before the AI planner is wired up.
// It places key sessions, the long ride and endurance riding into the rider's availability.

import { addDays, daysBetween, range, weekStart } from "./dates";
import { buildSession, LIBRARY_BY_ID } from "./library";
import { summarise } from "./metrics";
import { extendKeyDays } from "./fitday";
import { type Levels, paramsForLevel, systemOf, targetLevel } from "./progression";
import type { GoalType, SkeletonWeek } from "./skeleton";
import type { GymDay, Params, TrainingEvent, WeekType } from "./types";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";

interface KeyChoice {
  id: string;
  params?: Params;
}

const K = (id: string, params?: Params): KeyChoice => (params ? { id, params } : { id });

/** Key sessions by goal and week type, in priority order. */
const KEYS: Record<GoalType, Partial<Record<WeekType, KeyChoice[]>>> = {
  ftp: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-30s")], build: [K("threshold-4x8"), K("vo2-30-15")], specialty: [K("threshold-2x20"), K("threshold-4x8")] },
  tt10: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-30s")], build: [K("vo2-5x4"), K("threshold-4x8")], specialty: [K("race-pace-1x40", { rep_min: 25, work_pct: 100 }), K("vo2-30-15")] },
  tt25: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-30s")], build: [K("threshold-4x8"), K("threshold-2x20")], specialty: [K("race-pace-1x40"), K("threshold-4x8")] },
  tt50: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-30s")], build: [K("threshold-2x20"), K("threshold-4x8")], specialty: [K("race-pace-1x40", { rep_min: 50, work_pct: 92 }), K("threshold-2x20")] },
  short_climb: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-30s")], build: [K("vo2-30-15"), K("vo2-5x4")], specialty: [K("vo2-5x4", { reps: 6 }), K("anaerobic-reps")] },
  long_climb: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-30s")], build: [K("threshold-3x12"), K("threshold-4x8")], specialty: [K("threshold-4x8", { reps: 5 }), K("threshold-2x20")] },
  sprint_crit_road: { base: [K("threshold-3x12", { reps: 2 }), K("sprints-short")], build: [K("vo2-30-15"), K("sprints-short")], specialty: [K("anaerobic-reps"), K("sprints-30s")] },
};
/** Variety (spec 4.4 v2): each planned key session rotates week to week through a family of
 * sessions that train the same thing at a similar dose, so the stimulus stays on plan but the
 * rides don't repeat. The first member is the original choice. Base weeks use lighter families. */
const FAMILY: Record<string, KeyChoice[]> = {
  "base:threshold-3x12": [K("threshold-3x12", { reps: 2 }), K("sweet-spot"), K("sweet-spot-progressive", { reps: 2 }), K("sweet-spot-hills", { reps: 3 })],
  "threshold-3x12": [K("threshold-3x12"), K("threshold-2x15"), K("threshold-ladder"), K("climb-repeats-threshold")],
  "threshold-4x8": [K("threshold-4x8"), K("threshold-5x6"), K("threshold-hardstart"), K("threshold-cruise"), K("climb-repeats-threshold")],
  "threshold-2x20": [K("threshold-2x20"), K("sub-threshold-4x16"), K("threshold-2x15", { reps: 3, rep_min: 12 }), K("sweet-spot-long")],
  "vo2-30-15": [K("vo2-30-15"), K("vo2-40-20"), K("vo2-30-30"), K("vo2-varied")],
  "vo2-5x4": [K("vo2-5x4"), K("vo2-hardstart"), K("vo2-6x3"), K("vo2-hill-repeats"), K("vo2-pyramid"), K("vo2-descending")],
  "sprints-30s": [K("sprints-30s"), K("sprints-standing"), K("lead-out-sprints")],
  "sprints-short": [K("sprints-short"), K("sprints-cadence"), K("sprints-standing")],
  "anaerobic-reps": [K("anaerobic-reps"), K("punchy-climbs"), K("pursuit-2min"), K("crit-simulation")],
  "race-pace-1x40": [K("race-pace-1x40"), K("race-pace-3x10"), K("tt-simulation")],
};

/** The family member for this week. Keeps the original's parameters when it is chosen. */
function rotate(k: KeyChoice, week: SkeletonWeek): KeyChoice {
  const fam = (week.type === "base" && FAMILY[`base:${k.id}`]) || FAMILY[k.id];
  if (!fam) return k;
  const pick = fam[(week.weekNo - 1) % fam.length]!;
  return pick.id === k.id ? k : pick;
}

/** Supporting rides rotate too: a few endurance formats, never changing the dose much. */
const ENDURANCE_ROTATION = ["z2-endurance", "z2-rolling", "z2-cadence-drills", "z2-endurance", "z2-progressive", "z2-sprint-touches"];

const RECOVERY_KEY = K("threshold-3x12", { reps: 2, rep_min: 10 });
const TAPER_KEYS = [K("threshold-4x8", { reps: 3, rep_min: 6 }), K("vo2-5x4", { reps: 4, rep_min: 3 })];

export interface WeekPlanInput {
  week: SkeletonWeek;
  goal: GoalType;
  availability: Record<string, number>;
  gymDays: GymDay[];
  events: TrainingEvent[];
  /** Planned minutes of the reference week, for volume caps. Defaults to the skeleton target. */
  referenceMinutes?: number;
  /** Key-session dates just outside this week (e.g. last Sunday), so keys never land back to back. */
  neighbourKeyDays?: string[];
  /** Don't place anything before this date (mid-week starts). */
  fromDate?: string;
  /** Sessions already decided (rider's choice, already on the Bolt): kept as they are, and the
   * rest of the week is built around them. */
  pinned?: PlannedSessionInput[];
  /** Rider's progression levels: key-session doses are set from them (progression.ts). */
  levels?: Levels;
}

const minutesOf = (id: string, params?: Params) => summarise(buildSession(id, params)).minutes;

function blockedForKey(date: string, gym: GymDay[]): boolean {
  return gym.some((g) => g.type === "heavy_legs" && (daysBetween(g.date, date) === 1 || (g.date === date && g.time === "morning")));
}

function blockedForSprint(date: string, gym: GymDay[]): boolean {
  return gym.some((g) => g.type === "heavy_legs" && [1, 2].includes(daysBetween(g.date, date)));
}

/** Plan one calendar week. Returns sessions for every date in the week (events not included). */
export function planWeek(input: WeekPlanInput): PlannedSessionInput[] {
  const { week, goal, availability, gymDays, events } = input;
  const days = range(week.start, 7).filter((d) => !input.fromDate || d >= input.fromDate);
  const avail = (d: string) => availability[d] ?? 0;
  const out = new Map<string, PlannedSessionInput>();
  const pinnedDays = new Set<string>();
  for (const pn of input.pinned ?? []) if (days.includes(pn.date)) { out.set(pn.date, pn); pinnedDays.add(pn.date); }
  const keyDays = new Set<string>([...events.filter((e) => e.kind === "race" || e.priority === "key").map((e) => e.date), ...(input.neighbourKeyDays ?? []), ...[...out.values()].filter((x) => LIBRARY_BY_ID[x.libraryId]?.isKey).map((x) => x.date)]);
  const eventDays = new Set(events.map((e) => e.date));
  const fraction = days.length / 7;
  const target = Math.min(week.targetHours * 60 * fraction, input.referenceMinutes ? input.referenceMinutes * (week.type === "recovery" ? 0.68 : week.type === "taper" ? 0.58 : 1.08) : Infinity);

  // Rest day: the lowest-availability day without an event (Monday on ties).
  const restDay = [...days].filter((d) => !eventDays.has(d) && !pinnedDays.has(d)).sort((a, b) => avail(a) - avail(b))[0];

  // Key sessions.
  let keys: KeyChoice[];
  if (week.type === "recovery") keys = [RECOVERY_KEY];
  else if (week.type === "taper") keys = TAPER_KEYS;
  else if (week.type === "race") keys = [];
  else keys = (KEYS[goal][week.type] ?? []).slice(0, Math.max(0, week.keyDefault - keyDays.size)).map((k) => rotate(k, week));

  const isFree = (d: string) => d !== restDay && !eventDays.has(d) && !out.has(d);
  const nearKey = (d: string) => keyDays.has(addDays(d, -1)) || keyDays.has(addDays(d, 1));
  const preference = (d: string) => [1, 3, 5, 6, 2, 4, 0][(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7]!; // Tue, Thu, Sat first
  for (const k of keys) {
    const entry = LIBRARY_BY_ID[k.id]!;
    const sys = systemOf(entry.energySystem);
    // Dose from the rider's level, sized for each candidate day's time, so a high level never
    // makes the session too long for every weekday (it was then silently dropped).
    const doseFor = (d: string): Params | null => {
      if (input.levels && sys) return paramsForLevel(k.id, targetLevel(input.levels[sys], week.type), avail(d));
      return minutesOf(k.id, k.params) <= avail(d) ? (k.params ?? {}) : null;
    };
    const d = days
      .filter((x) => isFree(x) && !nearKey(x) && !blockedForKey(x, gymDays) && !(entry.energySystem === "sprint" && blockedForSprint(x, gymDays)))
      .sort((a, b) => preference(a) - preference(b))
      .find((x) => doseFor(x) !== null);
    if (!d) continue; // can't fit: drop the lowest-priority key rather than break a rule
    out.set(d, { date: d, slot: "morning", libraryId: k.id, params: doseFor(d)! });
    keyDays.add(d);
  }

  // Race week: openers the day before each race.
  for (const e of events.filter((x) => x.kind === "race")) {
    const d = addDays(e.date, -1);
    if (days.includes(d) && !out.has(d) && avail(d) >= 40) out.set(d, { date: d, slot: "morning", libraryId: "openers", params: { minutes: Math.min(60, avail(d)) } });
  }

  let used = [...out.values()].reduce((t, s) => t + minutesOf(s.libraryId, s.params), 0) + events.reduce((t, e) => t + (days.includes(e.date) ? e.expectedMinutes : 0), 0);

  // Long ride on the freest day, in loading weeks of 9 h or more.
  if (["base", "build", "specialty"].includes(week.type) && week.targetHours >= 9) {
    const d = days.filter(isFree).sort((a, b) => avail(b) - avail(a))[0];
    if (d && avail(d) >= 150) {
      const minutes = Math.round(Math.min(avail(d), 300, Math.max(150, target * 0.3)) / 15) * 15;
      if (used + minutes <= target) {
        out.set(d, { date: d, slot: "morning", libraryId: "long-ride", params: { minutes } });
        used += minutes;
      }
    }
  }

  // Fill the remaining days with endurance up to the target, never past availability.
  const fill = days.filter(isFree).sort((a, b) => avail(b) - avail(a));
  for (let i = 0; i < fill.length; i++) {
    const d = fill[i]!;
    const left = target - used;
    if (left < 30) break;
    const share = left / (fill.length - i);
    const isEasyDay = keyDays.has(addDays(d, 1)) || blockedForKey(d, gymDays);
    let minutes = Math.floor(Math.min(avail(d), share, 180) / 15) * 15;
    if (minutes < 45) {
      if (minutes >= 30) {
        out.set(d, { date: d, slot: "morning", libraryId: "recovery-spin", params: { minutes } });
        used += minutes;
      }
      continue;
    }
    if (isEasyDay) minutes = Math.min(minutes, 75);
    // Endurance days rotate format by week and day; the day before a key session stays plain.
    const fmt = isEasyDay ? "z2-endurance" : ENDURANCE_ROTATION[(week.weekNo + i) % ENDURANCE_ROTATION.length]!;
    const m = Math.max(45, minutes);
    const fits = fmt === "z2-endurance" || (m >= (LIBRARY_BY_ID[fmt]!.params.minutes?.min ?? 0) && m <= (LIBRARY_BY_ID[fmt]!.params.minutes?.max ?? Infinity) && !(fmt === "z2-sprint-touches" && blockedForSprint(d, gymDays)));
    out.set(d, { date: d, slot: "morning", libraryId: minutes <= 60 && isEasyDay ? "recovery-spin" : fits ? fmt : "z2-endurance", params: { minutes: m } });
    used += Math.max(45, minutes);
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export interface HorizonInput {
  today: string;
  days?: number; // default 14
  goal: GoalType;
  skeleton: SkeletonWeek[];
  ctx: ValidationContext;
  /** Sessions to keep as they are (see WeekPlanInput.pinned). */
  pinned?: PlannedSessionInput[];
  levels?: Levels;
}

export interface HorizonDay {
  date: string;
  state: "committed" | "draft";
  sessions: PlannedSessionInput[];
}

/** Build the rolling horizon from default weeks and validate it. Days 1-7 committed, 8-14 draft. */
export function planHorizon(h: HorizonInput): { days: HorizonDay[]; result: ReturnType<typeof validate> } {
  const n = h.days ?? 14;
  const last = addDays(h.today, n - 1);
  const weeks = [...new Set(range(h.today, n).map(weekStart))];
  const sessions: PlannedSessionInput[] = [];
  const histMinutes = (ws: string) => range(ws, 7).reduce((t, d) => t + (h.ctx.history.find((x) => x.date === d)?.minutes ?? 0), 0);
  for (const ws of weeks) {
    const week = h.skeleton.find((w) => w.start === ws);
    if (!week) continue;
    const ref = [...h.skeleton].filter((w) => w.start < ws && ["base", "build", "specialty"].includes(w.type)).pop();
    // The reference week the validator will use: ridden history if any, else what this horizon
    // already planned for it, else the block target.
    // Only a whole week planned inside this horizon is a fair reference; a part-week (horizon
    // starting mid-week) would squeeze the next week to almost nothing.
    const plannedIn = (start: string) => (weeks.includes(start) && start >= h.today ? sessions.filter((x) => weekStart(x.date) === start).reduce((t, x) => t + minutesOf(x.libraryId, x.params), 0) : 0);
    const refMinutes = ref ? histMinutes(ref.start) || plannedIn(ref.start) || ref.targetHours * 60 : undefined;
    const prevKeys = sessions.filter((x) => LIBRARY_BY_ID[x.libraryId]?.isKey).map((x) => x.date);
    const weekSessions = planWeek({
      fromDate: h.today,
      neighbourKeyDays: [...prevKeys, ...h.ctx.history.filter((x) => x.hadKey).map((x) => x.date)],
      week,
      goal: h.goal,
      availability: h.ctx.availability,
      gymDays: h.ctx.gymDays,
      events: h.ctx.events.filter((e) => weekStart(e.date) === ws),
      ...(h.pinned ? { pinned: h.pinned.filter((x) => weekStart(x.date) === ws) } : {}),
      ...(h.levels ? { levels: h.levels } : {}),
      ...(refMinutes ? { referenceMinutes: refMinutes } : {}),
    });
    sessions.push(...weekSessions.filter((s) => s.date >= h.today && s.date <= last));
  }
  // Health flag active (spec 4.6): no planned load until the rider clears it.
  if (h.ctx.healthFlags.some((f) => !f.clearedAt)) sessions.length = 0;
  // Spare time on key days becomes easy endurance, up to each week's hours target (pinned days
  // are left alone).
  const pinnedDates = new Set((h.pinned ?? []).map((x) => x.date));
  const extended = extendKeyDays(sessions, h.ctx, sessions.map((x) => x.date).filter((d) => !pinnedDates.has(d)), addDays(h.today, n - 1));
  sessions.splice(0, sessions.length, ...extended);
  const result = validate(sessions, h.ctx);
  const days = range(h.today, n).map((date, i) => ({ date, state: (i < 7 ? "committed" : "draft") as HorizonDay["state"], sessions: sessions.filter((s) => s.date === date) }));
  return { days, result };
}
