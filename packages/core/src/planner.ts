// Deterministic planner (spec 4.5 step 3, "default week"). Used when Claude is unavailable
// or its plan fails validation 3 times, and to show a plan before the AI planner is wired up.
// It places key sessions, the long ride and endurance riding into the rider's availability.

import { addDays, daysBetween, range, weekStart } from "./dates";
import { PURPOSE } from "./describe";
import { buildSession, LIBRARY_BY_ID } from "./library";
import { summarise } from "./metrics";
import { extendKeyDays, keyRoom } from "./fitday";
import { DEFAULT_LEVELS, type Levels, paramsForLevel, systemOf, targetLevel } from "./progression";
import { GOAL_PROFILES, type KeyChoice, keysFor, namedKeys } from "./goals";
import { activeFlag, returnRamp, type ReturnRamp, stageMinutes, stageOn } from "./returning";
import { OUTDOOR_ONLY, type TaperWindow, taperWindows, windowOn } from "./taper";
import { type GoalType, type SkeletonWeek, SPLIT_BY_TYPE } from "./skeleton";
import { type GymDay, legLoadOf, type Params, type TrainingEvent, type WeekType } from "./types";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";

const K = (id: string, params?: Params): KeyChoice => (params ? { id, params } : { id });

/** Key sessions for a week, in priority order (Key A, then Key B): the goal profile's for the
 * phase, with a rolled block's emphasis applied (goals.ts keysFor). */
export const keysOf = (goal: GoalType, week: Pick<SkeletonWeek, "type" | "emphasis" | "thresholdOnly">): KeyChoice[] => {
  if (week.type !== "base" && week.type !== "build" && week.type !== "specialty") return [];
  // Riders new to hard training start with controlled threshold work, in short reps.
  if (week.thresholdOnly) return [K("threshold-5x6"), K("threshold-4x8")].map((k, i) => ({ ...k, role: i ? "B" : "A" }));
  return keysFor(goal, week.type, week.emphasis);
};
/** A goal's intensity targets (%FTP parameters) stay as the goal sets them; the rider's level
 * sets the volume. */
const fixedPct = (k: KeyChoice): Params => Object.fromEntries(Object.entries(k.params ?? {}).filter(([n]) => /pct$/.test(n)));
/** Variety (spec 4.4 v2): each planned key session rotates week to week through a family of
 * sessions that train the same thing at a similar dose, so the stimulus stays on plan but the
 * rides don't repeat. The first member is the original choice. Base weeks use lighter families.
 * Rotations hold only sessions with moderate or strong evidence (library evidenceGrade): the
 * long-interval threshold formats of Seiler 2013 and the short-interval VO2 formats of
 * Rønnestad 2014/2020. Sweet spot has no trial behind it, so it is never rotated in. */
const FAMILY: Record<string, KeyChoice[]> = {
  "base:threshold-3x12": [K("threshold-3x12", { reps: 2 }), K("threshold-2x15", { reps: 2, rep_min: 12 }), K("sub-threshold-4x16", { reps: 3, rep_min: 12 }), K("climb-repeats-threshold", { reps: 4 })],
  "threshold-3x12": [K("threshold-3x12"), K("threshold-2x15"), K("sub-threshold-4x16"), K("climb-repeats-threshold")],
  "threshold-4x8": [K("threshold-4x8"), K("threshold-5x6"), K("climb-repeats-threshold"), K("threshold-2x15")],
  "threshold-2x20": [K("threshold-2x20"), K("sub-threshold-4x16"), K("threshold-2x15", { reps: 3, rep_min: 12 })],
  "vo2-30-15": [K("vo2-30-15"), K("vo2-40-20"), K("vo2-30-30"), K("vo2-varied")],
  "vo2-5x4": [K("vo2-5x4"), K("vo2-hardstart"), K("vo2-6x3"), K("vo2-hill-repeats")],
  "sprints-30s": [K("sprints-30s"), K("sprints-standing")],
  "sprints-short": [K("sprints-short"), K("sprints-standing")],
  "anaerobic-reps": [K("anaerobic-reps"), K("punchy-climbs"), K("pursuit-2min")],
  "sub-threshold-4x16": [K("sub-threshold-4x16"), K("threshold-2x15"), K("threshold-3x12")],
  "threshold-2x15": [K("threshold-2x15"), K("sub-threshold-4x16"), K("threshold-3x12")],
};

/** Key sessions with moderate or strong evidence, by energy system: what a weak-evidence key
 * session is swapped for unless the goal asks for it by name (race-specific work). */
const EVIDENCED: Record<string, string[]> = {
  threshold: ["threshold-4x8", "threshold-3x12", "threshold-5x6", "threshold-2x15", "sub-threshold-4x16", "climb-repeats-threshold"],
  vo2: ["vo2-30-15", "vo2-5x4", "vo2-40-20", "vo2-6x3", "vo2-30-30", "vo2-varied", "vo2-hardstart", "vo2-hill-repeats"],
  anaerobic: ["pursuit-2min", "punchy-climbs", "tabata"],
  sprint: ["sprints-30s", "sprints-short", "sprints-standing"],
};
const weak = (id: string) => ["weak", "practice_only"].includes(LIBRARY_BY_ID[id]?.evidenceGrade ?? "");
/** "Evidence: <source>." for a session's reason, so the rider sees what it rests on. */
const evidenceNote = (id: string) => (LIBRARY_BY_ID[id]?.source ? ` Evidence: ${LIBRARY_BY_ID[id]!.source}.` : "");

/** The family member for this week. Keeps the original's parameters when it is chosen. */
function rotate(k: KeyChoice, week: SkeletonWeek): KeyChoice {
  const fam = (week.type === "base" && FAMILY[`base:${k.id}`]) || FAMILY[k.id];
  if (!fam) return k;
  const pick = fam[(week.weekNo - 1) % fam.length]!;
  return pick.id === k.id ? k : { ...pick, ...(k.role ? { role: k.role } : {}), from: k };
}

/** Supporting rides rotate too: a few endurance formats, never changing the dose much. */
const ENDURANCE_ROTATION = ["z2-endurance", "z2-rolling", "z2-cadence-drills", "z2-endurance", "z2-progressive", "z2-sprint-touches"];

const RECOVERY_KEY = K("threshold-3x12", { reps: 2, rep_min: 10 });

export interface WeekPlanInput {
  /** The week already had a day with no riding. */
  restTaken?: boolean;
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
  /** Taper windows (taper.ts): mini-tapers before other races and the A taper's first days. */
  windows?: TaperWindow[];
  /** Days on the trainer: no long-ride or rolling formats. */
  indoorDays?: string[];
}

const minutesOf = (id: string, params?: Params) => summarise(buildSession(id, params)).minutes;

/** No key session on a heavy-legs day or the day after it (ride by day, gym in the evening), nor
 * after a morning session that loads the legs moderately (maintenance strength, a run). An evening
 * moderate session after a key ride is fine: hard days hard. Light sessions change nothing. */
export function blockedForKey(date: string, gym: GymDay[]): boolean {
  return gym.some((g) => {
    const load = legLoadOf(g);
    const gap = daysBetween(g.date, date);
    if (load === "heavy") return gap === 0 || gap === 1;
    return load === "moderate" && gap === 0 && g.time === "morning";
  });
}

const dowOf = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon 0

/** Day preference for a key session (lower is better), anchored on the heavy-legs day (report:
 * Key A about 36-44 h after the gym, so Wednesday after a Monday session; Key B in the longest
 * weekend slot, done fresh; never the day after the gym). Without a gym day: Tue, Thu, Sat. */
export function keyPreference(d: string, role: "A" | "B" | undefined, gym: GymDay[], avail: (d: string) => number): number {
  const heavy = gym.find((g) => legLoadOf(g) === "heavy" && !g.done && Math.abs(daysBetween(g.date, d)) <= 6 && daysBetween(g.date, d) >= 0);
  if (role === "B") return -avail(d) * 10 + ([5, 6].includes(dowOf(d)) ? (dowOf(d) === 5 ? 0 : 1) : 5);
  if (heavy) {
    const off = daysBetween(heavy.date, d);
    return off <= 1 ? 90 + off : off;
  }
  return [5, 0, 3, 1, 4, 2, 6][dowOf(d)]!;
}

/** Sprints need fresh legs: not within 48 h after heavy legs, nor the day after (or the morning
 * of) a moderate session. */
function blockedForSprint(date: string, gym: GymDay[]): boolean {
  return gym.some((g) => {
    const load = legLoadOf(g);
    const gap = daysBetween(g.date, date);
    if (load === "heavy") return gap === 1 || gap === 2 || (gap === 0 && g.time === "morning");
    return load === "moderate" && (gap === 1 || (gap === 0 && g.time === "morning"));
  });
}

/** Plan one calendar week. Returns sessions for every date in the week (events not included). */
export function planWeek(input: WeekPlanInput): PlannedSessionInput[] {
  const { week, goal, availability, gymDays, events } = input;
  const days = range(week.start, 7).filter((d) => !input.fromDate || d >= input.fromDate);
  const windows = input.windows ?? [];
  const indoor = new Set(input.indoorDays ?? []);
  // Taper days plan to the window's share of the day's time (rule 15).
  const avail = (d: string) => { const w = windowOn(windows, d); const m = availability[d] ?? 0; return w ? Math.floor((m * w.share) / 15) * 15 : m; };
  const out = new Map<string, PlannedSessionInput>();
  const pinnedDays = new Set<string>();
  for (const pn of input.pinned ?? []) if (days.includes(pn.date)) { out.set(pn.date, pn); pinnedDays.add(pn.date); }
  const keyDays = new Set<string>([...events.filter((e) => e.kind === "race" || e.priority === "key").map((e) => e.date), ...(input.neighbourKeyDays ?? []), ...[...out.values()].filter((x) => LIBRARY_BY_ID[x.libraryId]?.isKey).map((x) => x.date)]);
  const eventDays = new Set(events.map((e) => e.date));
  const fraction = days.length / 7;
  const target = Math.min(week.targetHours * 60 * fraction, input.referenceMinutes ? input.referenceMinutes * (week.type === "recovery" ? 0.68 : week.type === "taper" ? 0.58 : 1.08) : Infinity);

  // Rest day: the lowest-availability day without an event (Monday on ties).
  // A week re-planned part-way that has already had a day off doesn't need another.
  const restDay = input.restTaken ? undefined : [...days].filter((d) => !eventDays.has(d) && !pinnedDays.has(d)).sort((a, b) => avail(a) - avail(b))[0];

  // Key sessions.
  let keys: KeyChoice[];
  // Key sessions already in this week (pinned days, key events) count against its budget.
  // (The whole calendar week: keys already ridden before a mid-week re-plan count too.)
  const weekKeys = [...keyDays].filter((d) => d >= week.start && d <= addDays(week.start, 6)).length;
  const taperKeys = GOAL_PROFILES[goal].taperKeys;
  const budget = Math.max(0, (week.type === "recovery" ? Math.min(1, week.keyDefault) : week.keyDefault) - weekKeys);
  if (week.type === "recovery") keys = budget < 1 ? [] : [RECOVERY_KEY];
  else if (week.type === "taper") keys = taperKeys.slice(0, budget);
  else if (week.type === "race") keys = [];
  // A loading week whose last days start the taper: its keys before the taper, taper sessions after.
  else keys = [...keysOf(goal, week).slice(0, budget).map((k) => rotate(k, week)), ...(week.taperFrom ? taperKeys : [])];
  const isTaperKey = (k: KeyChoice) => week.type === "taper" || taperKeys.includes(k);
  // A key may sit on a taper day only if it's a taper session and the window allows one.
  const keyDayOk = (d: string, k: KeyChoice) => { const w = windowOn(windows, d); return w ? w.keys === "taper" && isTaperKey(k) : week.type === "taper" || !week.taperFrom || !isTaperKey(k); };
  let placedKeys = 0;

  const isFree = (d: string) => d !== restDay && !eventDays.has(d) && !out.has(d);
  const nearKey = (d: string) => keyDays.has(addDays(d, -1)) || keyDays.has(addDays(d, 1));
  for (const k0 of keys) {
    if (placedKeys >= budget) break;
    // Slot-aware: on each day in preference order, this week's session or, if it can't fit the
    // day's time, the profile's own choice or another member of its family (so Wednesday's 75
    // minutes holds a 4 × 8 or 30/15s rather than the key moving to another day).
    const orig = k0.from ?? k0;
    const fam = (week.type === "base" && FAMILY[`base:${orig.id}`]) || FAMILY[orig.id] || [];
    const options: KeyChoice[] = [k0, ...(k0.from ? [k0.from] : []), ...fam.map((f) => ({ ...f, ...(orig.role ? { role: orig.role } : {}) }))].filter((o, i, a) => a.findIndex((x) => x.id === o.id) === i);
    const doseFor = (k: KeyChoice, d: string): Params | null => {
      const sys = systemOf(LIBRARY_BY_ID[k.id]!.energySystem);
      // Dose from the rider's level, sized for the day's time, so a high level never makes the
      // session too long for every weekday (it was then silently dropped).
      if (input.levels && sys) return paramsForLevel(k.id, targetLevel(input.levels[sys], week.type), avail(d), fixedPct(k));
      return minutesOf(k.id, k.params) <= avail(d) ? (k.params ?? {}) : null;
    };
    const sprinty = LIBRARY_BY_ID[k0.id]!.energySystem === "sprint";
    const dayList = days
      .filter((x) => isFree(x) && !nearKey(x) && keyDayOk(x, k0) && !blockedForKey(x, gymDays) && !(sprinty && blockedForSprint(x, gymDays)))
      .sort((a, b) => keyPreference(a, k0.role, gymDays, avail) - keyPreference(b, k0.role, gymDays, avail));
    let placed = false;
    for (const d of dayList) {
      for (const k of options) {
        const params = doseFor(k, d);
        if (!params) continue;
        out.set(d, { date: d, slot: "morning", libraryId: k.id, params });
        keyDays.add(d);
        placed = true;
        placedKeys++;
        break;
      }
      if (placed) break;
    }
    // Can't fit anywhere: the lowest-priority key is dropped rather than a rule broken.
  }

  // Openers the day before an A or B race (a C race is ridden as a key session, nothing more).
  for (const e of events.filter((x) => x.kind === "race" && x.priority !== "C")) {
    const d = addDays(e.date, -1);
    // Openers are the mini-taper's one exception, so they use the day's full time, not its share.
    const raw = availability[d] ?? 0;
    if (days.includes(d) && !out.has(d) && !eventDays.has(d) && raw >= 40) out.set(d, { date: d, slot: "morning", libraryId: "openers", params: { minutes: Math.min(60, raw) } });
  }

  let used = [...out.values()].reduce((t, s) => t + minutesOf(s.libraryId, s.params), 0) + events.reduce((t, e) => t + (days.includes(e.date) ? e.expectedMinutes : 0), 0);

  // Long ride on the freest day, in loading weeks of 9 h or more.
  if (["base", "build", "specialty"].includes(week.type) && week.targetHours >= 9) {
    const d = days.filter((x) => isFree(x) && !indoor.has(x) && !windowOn(windows, x)).sort((a, b) => avail(b) - avail(a))[0];
    if (d && avail(d) >= 150) {
      const minutes = Math.round(Math.min(avail(d), 300, Math.max(150, target * 0.3)) / 15) * 15;
      if (used + minutes <= target) {
        out.set(d, { date: d, slot: "morning", libraryId: "long-ride", params: { minutes } });
        used += minutes;
      }
    }
  }

  // Fill the remaining days with endurance up to the target, never past availability.
  let fill = days.filter(isFree).sort((a, b) => avail(b) - avail(a));
  // Hours built from recent riding can be far fewer than the free time: a few worthwhile rides on
  // separate days, not a little every day.
  if (week.fullHours !== undefined) {
    const n = Math.max(1, Math.round((target - used) / 75));
    const picks: string[] = [];
    const near = (d: string) => [...out.keys(), ...picks].some((x) => Math.abs(daysBetween(x, d)) === 1);
    while (picks.length < Math.min(n, fill.length)) picks.push(fill.find((d) => !picks.includes(d) && !near(d)) ?? fill.find((d) => !picks.includes(d))!);
    fill = picks;
  }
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
    const fits = fmt === "z2-endurance" || (!(indoor.has(d) && OUTDOOR_ONLY(fmt)) && m >= (LIBRARY_BY_ID[fmt]!.params.minutes?.min ?? 0) && m <= (LIBRARY_BY_ID[fmt]!.params.minutes?.max ?? Infinity) && !(fmt === "z2-sprint-touches" && blockedForSprint(d, gymDays)));
    out.set(d, { date: d, slot: "morning", libraryId: minutes <= 60 && isEasyDay ? "recovery-spin" : fits ? fmt : "z2-endurance", params: { minutes: m } });
    used += Math.max(45, minutes);
  }
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** The rides of a graded return (returning.ts) for the days in `dates`: every other day first, short
 * and easy, then a controlled threshold session, then a second key session. */
export function returnSessions(ramp: ReturnRamp, ctx: ValidationContext, dates: string[], levels: Levels = DEFAULT_LEVELS, taken: PlannedSessionInput[] = []): (PlannedSessionInput & { reason: string })[] {
  const out: (PlannedSessionInput & { reason: string })[] = [];
  const events = new Set(ctx.events.map((e) => e.date));
  const isKeyId = (id: string) => Boolean(LIBRARY_BY_ID[id]?.isKey);
  ramp.stages.forEach((stage, i) => {
    const all = range(addDays(ramp.from, i * 7), 7);
    const last = i === ramp.stages.length - 1 && ramp.stages.length > 1;
    const fixed = taken.filter((s) => all.includes(s.date));
    const past = ctx.history.filter((h) => all.includes(h.date) && h.date < ctx.today);
    let left = stageMinutes(ramp, i, ctx.skeleton) - past.reduce((t, h) => t + h.minutes, 0) - fixed.reduce((t, s) => t + minutesOf(s.libraryId, s.params), 0);
    const free = all.filter((d) => dates.includes(d) && d >= ctx.today && !events.has(d) && !fixed.some((s) => s.date === d) && (ctx.availability[d] ?? 0) >= 30);
    const keyDates = new Set([...ctx.history.filter((h) => h.hadKey && h.date >= ramp.from && h.date < ctx.today).map((h) => h.date), ...[...taken, ...out].filter((s) => isKeyId(s.libraryId)).map((s) => s.date)]);
    // Key sessions: threshold first, held two levels below where the rider was.
    const wanted: { id: string; reason: string }[] = [
      { id: "threshold-4x8", reason: "Your first hard session back: controlled threshold, set below where you were. Stop if anything hurts or feels wrong." },
      { id: "threshold-3x12", reason: "A second controlled session now the first weeks back are done." },
    ].slice(0, Math.max(0, stage.keys - [...keyDates].filter((d) => all.includes(d)).length));
    // No more hard sessions in any seven days than the stage allows (the one before counts too).
    const roomFor = (x: string) => range(x, 7).every((end) => range(addDays(end, -6), 7).filter((y) => keyDates.has(y)).length < stage.keys);
    for (const k of wanted) {
      const d = free.filter((x) => roomFor(x) && (i > 0 || x > addDays(ramp.from, 3)) && !out.some((s) => s.date === x) && !keyDates.has(addDays(x, -1)) && !keyDates.has(addDays(x, 1)) && !keyDates.has(x) && !blockedForKey(x, ctx.gymDays)).sort((a, b) => keyPreference(a, "A", ctx.gymDays, (y) => ctx.availability[y] ?? 0) - keyPreference(b, "A", ctx.gymDays, (y) => ctx.availability[y] ?? 0))[0];
      const params = d ? paramsForLevel(k.id, Math.max(1, levels.threshold - (last ? 1 : 2)), Math.min(ctx.availability[d] ?? 0, stage.longest, left)) : null;
      if (!d || !params) continue;
      out.push({ date: d, slot: "morning", libraryId: k.id, params, reason: k.reason });
      keyDates.add(d);
      left -= minutesOf(k.id, params);
    }
    // Easy rides: alternate days first, so there's a day to see how each one sat.
    const order = [0, 2, 4, 6, 5, 1, 3];
    const rides = (i === 0 ? 4 : i === 1 ? 5 : 6) - out.filter((s) => all.includes(s.date)).length - past.filter((h) => h.minutes > 0).length - fixed.length;
    const picks = order.map((n) => all[n]!).filter((d) => free.includes(d) && !out.some((s) => s.date === d)).slice(0, Math.max(0, rides));
    // The shortest slots first, so time they can't use goes to the longer ones.
    const slots = picks.map((d) => ({ d, max: Math.min(ctx.availability[d] ?? 0, stage.longest) })).sort((a, b) => a.max - b.max);
    slots.forEach(({ d, max }, j) => {
      const m = Math.floor(Math.min(max, left / (slots.length - j)) / 5) * 5;
      if (m < 30) return;
      left -= m;
      out.push({ date: d, slot: "morning", libraryId: m < 45 ? "recovery-spin" : "z2-endurance", params: { minutes: m }, reason: i === 0 ? "Easy riding only in your first week back. Finish feeling you could do more." : "Easy riding while your training builds back up." });
    });
  });
  return out.sort((a, b) => a.date.localeCompare(b.date));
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
export function planHorizon(hIn: HorizonInput): { days: HorizonDay[]; result: ReturnType<typeof validate> } {
  const n = hIn.days ?? 14;
  // Coming back after a health flag: the ramp's days have their own rides, and the ordinary weeks
  // are planned around them (no time left over on those days for anything else).
  const ramp = returnRamp(hIn.ctx.healthFlags, hIn.today);
  const rampDays = range(hIn.today, n).filter((d) => stageOn(ramp, d) !== null);
  const back = ramp ? returnSessions(ramp, hIn.ctx, rampDays, hIn.levels, hIn.pinned) : [];
  const h: HorizonInput = ramp
    ? { ...hIn, pinned: [...(hIn.pinned ?? []), ...back], ctx: { ...hIn.ctx, availability: { ...hIn.ctx.availability, ...Object.fromEntries(rampDays.map((d) => [d, 0])) } } }
    : hIn;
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
    // Never below the reference week's own target: a short week (illness, riding never synced)
    // doesn't hold the next one back; fitness and form rules (1 and 2) guard the ramp instead.
    const refMinutes = ref ? Math.max(histMinutes(ref.start) || plannedIn(ref.start), ref.targetHours * 60) : undefined;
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
      windows: taperWindows(h.skeleton, h.ctx.events),
      ...(h.ctx.indoorDays ? { indoorDays: h.ctx.indoorDays } : {}),
      restTaken: h.ctx.history.some((x) => weekStart(x.date) === ws && x.date < h.today && x.minutes === 0 && !x.estimated),
    });
    sessions.push(...weekSessions.filter((s) => s.date >= h.today && s.date <= last));
  }
  // Health flag active (spec 4.6): no planned load until the rider clears it.
  const flagged = Boolean(activeFlag(h.ctx.healthFlags));
  if (flagged) sessions.length = 0;
  // Spare time on key days becomes easy endurance, up to each week's hours target (pinned days
  // are left alone).
  const pinnedDates = new Set((h.pinned ?? []).map((x) => x.date));
  const free = range(h.today, n).filter((d) => !pinnedDates.has(d) && !rampDays.includes(d));
  // From here the real availability: the ramp's rides are planned sessions like any other.
  const ctx = hIn.ctx;
  const strong = flagged ? sessions : (strengthenWeeks(sessions, ctx, { goal: h.goal, only: free, ...(h.levels ? { levels: h.levels } : {}) }) as PlannedSessionInput[]);
  const extended = extendKeyDays(strong, ctx, free, addDays(h.today, n - 1));
  sessions.splice(0, sessions.length, ...softenForReadiness(extended, ctx, free));
  const result = validate(sessions, ctx);
  const days = range(h.today, n).map((date, i) => ({ date, state: (i < 7 ? "committed" : "draft") as HorizonDay["state"], sessions: sessions.filter((s) => s.date === date) }));
  return { days, result };
}

/** Readiness amber (readiness.ts): a key session today or tomorrow becomes steady endurance for
 * the same time (report: downgrade the day, keep the minutes); the week's other key sessions stay. */
export function softenForReadiness<T extends PlannedSessionInput>(plan: T[], ctx: ValidationContext, only?: string[]): (T | PlannedSessionInput)[] {
  if (ctx.readiness?.state !== "amber") return plan;
  const soon = new Set([ctx.today, addDays(ctx.today, 1)]);
  return plan.map((s) => {
    if (!soon.has(s.date) || (only && !only.includes(s.date)) || !LIBRARY_BY_ID[s.libraryId]?.isKey) return s;
    const minutes = Math.max(45, Math.min(180, Math.floor(minutesOf(s.libraryId, s.params) / 5) * 5));
    return { date: s.date, slot: s.slot, libraryId: "z2-endurance", params: { minutes }, reason: `Easy today instead of the planned key session: ${ctx.readiness!.reasons[0]?.toLowerCase() ?? "readiness is down"}. Same time on the bike, all steady.` } as PlannedSessionInput;
  });
}

// ---------------------------------------------------------------------------------------------
// Long-term improvement (applied to every plan, Claude's or the standard one): each loading week
// gets its quality sessions and some middle-intensity riding. The evidence for trained riders on
// Evidence review (training_science_foundations rule 5; vo2_sprint_strength; threshold_tt plans):
// at 10-15 h a week, two quality sessions a week (one longer threshold interval, one short VO2
// interval) with the rest mostly easy; three only for a couple of overload weeks in a build phase
// (Rønnestad 2014/2020), which the skeleton marks with keyDefault 3. A pyramidal base with a
// controlled middle (5-10% of time at tempo/threshold) moving towards polarised before racing
// (Rosenblat 2025; Filipas 2022). From build, the long ride carries late efforts (Spragg 2022).
// Done as checked repairs rather than as rules the planner must get right first time: each change
// is kept only if the whole plan still passes every rule, so this can only improve the plan,
// never break it.

/** Quality sessions per week type when the skeleton asks for fewer; overload weeks ask for 3. */
export const KEY_TARGET: Record<WeekType, number> = { base: 2, build: 2, specialty: 2, recovery: 1, taper: 2, race: 0 };
const LOADING_TYPES: WeekType[] = ["base", "build", "specialty"];

export interface StrengthenInput {
  goal: GoalType;
  levels?: Levels;
  /** Only these dates may change (open days); default every date in the plan from today. */
  only?: string[];
}

type Session = PlannedSessionInput & { reason?: string };

const failKeys = (plan: PlannedSessionInput[], ctx: ValidationContext) => new Set(validate(plan, ctx).findings.filter((f) => f.severity === "fail").map((f) => `${f.rule}|${f.date ?? ""}`));

/** Accept `trial` only if it adds no rule failure the plan didn't already have. */
function noWorse(trial: PlannedSessionInput[], before: Set<string>, ctx: ValidationContext): boolean {
  for (const k of failKeys(trial, ctx)) if (!before.has(k)) return false;
  return true;
}

export function strengthenWeeks<T extends Session>(planIn: T[], ctx: ValidationContext, input: StrengthenInput): (T | Session)[] {
  let plan: (T | Session)[] = planIn.map((s) => ({ ...s }));
  const levels = input.levels ?? DEFAULT_LEVELS;
  const changeable = (s: Session) => s.date >= ctx.today && (!input.only || input.only.includes(s.date));
  const weeks = [...new Set(plan.map((s) => weekStart(s.date)))];
  for (const ws of weeks) {
    const week = ctx.skeleton.find((w) => w.start === ws);
    if (week?.type === "recovery" && week.easyVolume) plan = fillWeek(plan, ctx, week, changeable);
    if (!week || !LOADING_TYPES.includes(week.type)) continue;
    const inWeek = (d: string) => d >= ws && d <= addDays(ws, 6);
    const isKey = (s: Session) => Boolean(LIBRARY_BY_ID[s.libraryId]?.isKey);
    // Races and key group rides still to come count as the week's key sessions (a C race is one).
    const histKeys = ctx.history.filter((h) => inWeek(h.date) && h.date < ctx.today && h.hadKey).length + ctx.events.filter((e) => inWeek(e.date) && e.date >= ctx.today && (e.kind === "race" || e.priority === "key")).length;
    const windows = taperWindows(ctx.skeleton, ctx.events);

    // 0. Quality sessions rest on evidence: a weak-evidence key session (sweet spot, ladders,
    // cruise intervals...) becomes a moderate- or strong-evidence one for the same energy system,
    // unless the goal names it for this phase (race-specific work).
    const named = namedKeys(input.goal);
    for (const day of plan.filter((s) => inWeek(s.date) && changeable(s) && isKey(s) && weak(s.libraryId) && !named.has(s.libraryId))) {
      const lib = LIBRARY_BY_ID[day.libraryId]!;
      const sys = systemOf(lib.energySystem);
      const pool = EVIDENCED[lib.energySystem];
      if (!sys || !pool) continue;
      const used = new Set(plan.filter((s) => inWeek(s.date)).map((s) => s.libraryId));
      const avail = ctx.availability[day.date] ?? 0;
      const before = failKeys(plan, ctx);
      const start = (week.weekNo - 1) % pool.length;
      for (const id of [...pool.slice(start), ...pool.slice(0, start)].filter((id) => !used.has(id))) {
        const params = paramsForLevel(id, targetLevel(levels[sys], week.type), avail);
        if (!params || minutesOf(id, params) > avail) continue;
        const swapped: Session = { date: day.date, slot: day.slot, libraryId: id, params, reason: (PURPOSE[id]?.why ?? "A quality session with research behind it.") + evidenceNote(id) };
        const trial = plan.map((s) => (s === day ? swapped : s));
        if (noWorse(trial, before, ctx)) {
          plan = trial;
          break;
        }
      }
    }

    // 1. Quality sessions: up to the week's target.
    const target = week.keyMax !== undefined ? week.keyDefault : Math.max(week.keyDefault, KEY_TARGET[week.type]);
    for (let guard = 0; guard < 3; guard++) {
      const have = histKeys + plan.filter((s) => inWeek(s.date) && isKey(s)).length;
      if (have >= target) break;
      const usedIds = new Set(plan.filter((s) => inWeek(s.date) && isKey(s)).map((s) => s.libraryId));
      const longest = Math.max(0, ...plan.filter((s) => inWeek(s.date)).map((s) => minutesOf(s.libraryId, s.params)));
      const choices = [...keysOf(input.goal, week), ...keysOf(input.goal, { type: "build", ...(week.emphasis ? { emphasis: week.emphasis } : {}), ...(week.thresholdOnly ? { thresholdOnly: true } : {}) })].map((k) => rotate(k, week)).filter((k) => !usedIds.has(k.id));
      const role = choices[0]?.role;
      const av = (d: string) => ctx.availability[d] ?? 0;
      const candidates = plan.filter((s) => inWeek(s.date) && changeable(s) && !isKey(s) && ["endurance", "tempo"].includes(LIBRARY_BY_ID[s.libraryId]?.energySystem ?? "") && av(s.date) >= 60 && !windowOn(windows, s.date) && !blockedForKey(s.date, ctx.gymDays)).sort((a, b) => keyPreference(a.date, role, ctx.gymDays, av) - keyPreference(b.date, role, ctx.gymDays, av));
      const before = failKeys(plan, ctx);
      let added = false;
      for (const day of candidates) {
        const avail = ctx.availability[day.date] ?? 0;
        const mins = minutesOf(day.libraryId, day.params);
        // The long ride becomes a long ride with late efforts; other days take an interval session.
        const options: KeyChoice[] = week.type !== "base" && mins >= 180 && mins === longest ? [K("long-ride-late-efforts", { minutes: Math.min(300, Math.max(180, Math.round(mins / 15) * 15)) })] : choices;
        for (const k of options) {
          const sys = systemOf(LIBRARY_BY_ID[k.id]!.energySystem);
          const params = k.id === "long-ride-late-efforts" && k.params?.minutes ? { ...k.params } : sys ? paramsForLevel(k.id, targetLevel(levels[sys], week.type), avail, fixedPct(k)) : null;
          if (!params || minutesOf(k.id, params) > avail) continue;
          const swapped: Session = { date: day.date, slot: day.slot, libraryId: k.id, params, reason: (k.id === "long-ride-late-efforts" ? "The long ride carries some race-pace work late on, when you're tired: it trains durability, holding power deep into a ride." : (PURPOSE[k.id]?.why ?? "A quality session: two a week, the rest mostly easy, is what the research supports.")) + evidenceNote(k.id) };
          const trial = plan.map((s) => (s === day ? swapped : s));
          if (noWorse(trial, before, ctx)) {
            plan = trial;
            added = true;
            break;
          }
        }
        if (added) break;
      }
      if (!added) break;
    }

    // 3. Volume (fills the week towards its hours; see fillWeek below).
    plan = fillWeek(plan, ctx, week, changeable);

    // 2. Middle-intensity riding: a week with almost none gets tempo (a tempo finish on the long
    // ride first, then a tempo ride), never the day before a quality session, until the week is
    // near its share (at most two changes).
    const split = week.split ?? SPLIT_BY_TYPE[week.type];
    if (!split) continue;
    for (let guard = 0; guard < 2; guard++) {
      const days = plan.filter((s) => inWeek(s.date));
      const load = days.reduce((t, s) => { const z = summarise(buildSession(s.libraryId, s.params)).zones; return { all: t.all + z.low + z.mid + z.high, mid: t.mid + z.mid }; }, { all: 0, mid: 0 });
      if (load.all === 0 || (100 * load.mid) / load.all >= split.mid - 5) break;
      const keyDates = new Set(days.filter(isKey).map((s) => s.date));
      const longest = Math.max(0, ...days.map((s) => minutesOf(s.libraryId, s.params)));
      const easyDays = days
        .filter((s) => changeable(s) && !isKey(s) && LIBRARY_BY_ID[s.libraryId]?.energySystem === "endurance" && s.libraryId !== "long-ride-tempo-finish" && s.libraryId !== "long-ride-tempo-blocks" && !keyDates.has(addDays(s.date, 1)) && minutesOf(s.libraryId, s.params) >= 60)
        .sort((a, b) => minutesOf(b.libraryId, b.params) - minutesOf(a.libraryId, a.params));
      const before = failKeys(plan, ctx);
      let done = false;
      for (const day of easyDays) {
        const mins = minutesOf(day.libraryId, day.params);
        const options: Session[] = mins >= 150 && mins === longest
          ? (() => {
              // The long ride's tempo alternates week to week: a tempo finish, or tempo blocks mid-ride.
              const finish: Session = { date: day.date, slot: day.slot, libraryId: "long-ride-tempo-finish", params: { minutes: Math.min(300, Math.round(mins / 15) * 15), finish_min: 30 }, reason: "The long ride finishes with 30 minutes of tempo: steady, comfortably hard riding on tired legs." + evidenceNote("long-ride-tempo-finish") };
              const blocks: Session = { date: day.date, slot: day.slot, libraryId: "long-ride-tempo-blocks", params: { minutes: Math.max(150, Math.min(300, Math.round(mins / 15) * 15)), blocks: 2, block_min: 15 }, reason: (PURPOSE["long-ride-tempo-blocks"]?.why ?? "") + evidenceNote("long-ride-tempo-blocks") };
              // Every third base week the tempo goes in a midweek ride instead, and the long ride
              // takes another format (step 5).
              if (week.type === "base" && week.weekNo % 3 === 0) return [];
              return week.weekNo % 2 === 0 ? [blocks, finish] : [finish, blocks];
            })()
          : week.type !== "base" ? [] : TEMPO_OPTIONS.filter((p) => minutesOf(p.libraryId, p.params) <= mins && (week.recommendedHours === undefined || minutesOf(p.libraryId, p.params) >= mins - 20)).map((p) => ({ date: day.date, slot: day.slot, ...p, reason: "Tempo: steady, comfortably hard blocks between your easy riding and the hard sessions, the controlled middle of a pyramidal base. Evidence: Rosenblat et al. 2025 (pyramidal and polarised equal); Filipas et al. 2022 (pyramidal, then polarised)." }));
        // Never past the phase's middle-zone share (step 4 would only take it out again).
        const midOk = (trial: Session[]) => { const z = trial.filter((s) => inWeek(s.date)).reduce((t, s) => { const q = summarise(buildSession(s.libraryId, s.params)).zones; return { all: t.all + q.low + q.mid + q.high, mid: t.mid + q.mid }; }, { all: 0, mid: 0 }); return z.all === 0 || (100 * z.mid) / z.all <= split.mid; };
        const pick = options.find((o) => { const trial = plan.map((s) => (s === day ? o : s)); return midOk(trial) && !bunched(o, trial, ctx) && noWorse(trial, before, ctx); });
        if (pick) {
          plan = plan.map((s) => (s === day ? pick : s));
          done = true;
          break;
        }
      }
      if (!done) break;
    }

    // 4. Middle zone kept controlled: a week above its phase share (pyramidal base 12.5%, build
    // 12.5%, race-specific 7.5%; the evidence review's "controlled middle") turns tempo rides
    // into endurance and a tempo finish into a plain long ride, same length, until it is back.
    for (let guard = 0; guard < 4; guard++) {
      const days = plan.filter((s) => inWeek(s.date));
      const load = days.reduce((t, s) => { const z = summarise(buildSession(s.libraryId, s.params)).zones; return { all: t.all + z.low + z.mid + z.high, mid: t.mid + z.mid }; }, { all: 0, mid: 0 });
      if (load.all === 0 || (100 * load.mid) / load.all <= split.mid) break;
      const midDays = days
        .filter((s) => changeable(s) && !isKey(s) && (LIBRARY_BY_ID[s.libraryId]?.energySystem === "tempo" || s.libraryId === "long-ride-tempo-finish" || s.libraryId === "long-ride-tempo-blocks"))
        .sort((a, b) => summarise(buildSession(b.libraryId, b.params)).zones.mid - summarise(buildSession(a.libraryId, a.params)).zones.mid);
      const before = failKeys(plan, ctx);
      let eased = false;
      for (const day of midDays) {
        const mins = Math.max(60, Math.round(minutesOf(day.libraryId, day.params) / 15) * 15);
        const easy: Session = day.libraryId === "long-ride-tempo-finish" || day.libraryId === "long-ride-tempo-blocks"
          ? { date: day.date, slot: day.slot, libraryId: "long-ride", params: { minutes: Math.max(150, mins) }, reason: "A steady long ride: the week already has its share of tempo." + evidenceNote("long-ride") }
          : { date: day.date, slot: day.slot, libraryId: "z2-endurance", params: { minutes: mins }, reason: "Steady endurance: the week already has its share of tempo, so this stays easy." + evidenceNote("z2-endurance") };
        const trial = plan.map((s) => (s === day ? easy : s));
        if (noWorse(trial, before, ctx)) {
          plan = trial;
          eased = true;
          break;
        }
      }
      if (!eased) break;
    }

    // 5. Long-ride variety: the weekend's long easy rides rotate through formats with the same easy
    // dose (rolling, sprints, late sprints, building, fast spin, tempo blocks), never the same on
    // both days of a pair and never past the phase's middle-zone share or any rule.
    plan = varyLongRides(plan, ctx, week, changeable, split);
  }
  return spreadHard(plan, ctx, changeable).sort((a, b) => a.date.localeCompare(b.date));
}

/** Enough time at tempo or harder that the next day should be easy, key session or not. */
const DEMANDING_MIN = 20;
const demanding = (s: PlannedSessionInput) => {
  if (LIBRARY_BY_ID[s.libraryId]?.isKey) return true;
  const z = summarise(buildSession(s.libraryId, s.params)).zones;
  return z.mid + z.high >= DEMANDING_MIN;
};

/** A demanding ride with another demanding day (planned, ridden or a race) either side of it. */
const bunched = (s: Session, plan: Session[], ctx: ValidationContext) =>
  demanding(s) && [-1, 1].some((n) => {
    const d = addDays(s.date, n);
    return plan.some((x) => x.date === d && demanding(x)) || ctx.history.some((h) => h.date === d && h.hadKey) || ctx.events.some((e) => e.date === d);
  });

/** Hard days don't bunch: a tempo ride next to a hard session, or next to another tempo ride, becomes
 * plain endurance of the same length. Key sessions are kept apart by rule 7; this covers the rest. */
function spreadHard<T extends Session>(planIn: (T | Session)[], ctx: ValidationContext, changeable: (s: Session) => boolean): (T | Session)[] {
  let plan = [...planIn].sort((a, b) => a.date.localeCompare(b.date));
  for (const s of plan) {
    if (LIBRARY_BY_ID[s.libraryId]?.isKey || !changeable(s)) continue;
    if (!bunched(s, plan, ctx)) continue;
    const mins = Math.round(minutesOf(s.libraryId, s.params) / 15) * 15;
    const id = mins > 180 ? "long-ride" : "z2-endurance";
    const plain: Session = { date: s.date, slot: s.slot, libraryId: id, params: { minutes: Math.max(45, mins) }, reason: "Steady riding: there's a harder day next to this one, so this stays easy." + evidenceNote(id) };
    const trial = plan.map((x) => (x === s ? plain : x));
    if (noWorse(trial, failKeys(plan, ctx), ctx)) plan = trial;
  }
  return plan;
}

/** Long-ride formats in rotation order; "long-ride" itself stays in so the plain ride still comes up. */
export const LONG_RIDE_ROTATION = ["long-ride-rolling", "long-ride-sprints", "long-ride-progressive", "long-ride", "long-ride-tempo-blocks", "long-ride-late-sprints", "long-ride-cadence"];

const LONG_REASON: Record<string, string> = {
  "long-ride": "A steady long ride: plain easy volume, the base the key sessions sit on.",
};

function varyLongRides<T extends Session>(planIn: T[], ctx: ValidationContext, week: SkeletonWeek, changeable: (s: Session) => boolean, split: { mid: number }): (T | Session)[] {
  let plan: (T | Session)[] = planIn;
  const ws = week.start;
  const inWeek = (d: string) => d >= ws && d <= addDays(ws, 6);
  const plainLong = (s: Session) => (s.libraryId === "long-ride" || s.libraryId === "z2-endurance") && minutesOf(s.libraryId, s.params) >= 120;
  // The week's two longest easy rides (the weekend pair for a rider with long weekend slots).
  const longs = plan.filter((s) => inWeek(s.date) && changeable(s) && plainLong(s)).sort((a, b) => minutesOf(b.libraryId, b.params) - minutesOf(a.libraryId, a.params)).slice(0, 2).sort((a, b) => a.date.localeCompare(b.date));
  const midShare = (trial: Session[]) => { const z = trial.filter((s) => inWeek(s.date)).reduce((t, s) => { const q = summarise(buildSession(s.libraryId, s.params)).zones; return { all: t.all + q.low + q.mid + q.high, mid: t.mid + q.mid }; }, { all: 0, mid: 0 }); return z.all === 0 ? 0 : (100 * z.mid) / z.all; };
  const used = new Set(plan.filter((s) => inWeek(s.date)).map((s) => s.libraryId));
  longs.forEach((day, i) => {
    const mins = Math.round(minutesOf(day.libraryId, day.params) / 15) * 15;
    const start = (week.weekNo * 2 + i) % LONG_RIDE_ROTATION.length;
    const order = [...LONG_RIDE_ROTATION.slice(start), ...LONG_RIDE_ROTATION.slice(0, start)];
    const before = failKeys(plan, ctx);
    for (const id of order) {
      if (id !== "long-ride" && used.has(id)) continue;
      const spec = LIBRARY_BY_ID[id]!.params.minutes!;
      if (mins < spec.min || mins > spec.max) continue;
      if ((id === "long-ride-sprints" || id === "long-ride-late-sprints") && blockedForSprint(day.date, ctx.gymDays)) continue;
      const ride: Session = { date: day.date, slot: day.slot, libraryId: id, params: { minutes: mins }, reason: (LONG_REASON[id] ?? `${PURPOSE[id]?.why ?? "Easy volume in a different shape."}`) + evidenceNote(id) };
      const trial = plan.map((s) => (s === day ? ride : s));
      if (bunched(ride, trial, ctx)) continue; // hard days stay apart
      // Formats with middle-zone time only when the week has room for it.
      if (midShare(trial) > split.mid && midShare(trial) > midShare(plan)) continue;
      if (!noWorse(trial, before, ctx)) continue;
      plan = trial;
      used.add(id);
      break;
    }
  });
  return plan;
}

/** Volume: the week lands near its target hours (the rider's available time when the plan is
 * fitted to it, as JOIN and TrainerRoad plan within your schedule; otherwise the block's hours).
 * Key days use their spare time first: easy endurance after the main set (extend_min), the
 * intervals unchanged. Then the long ride grows towards the week's long-ride length (Dynamic
 * Endurance) and the other endurance rides by 15 minutes, never past the day's time, the long
 * ride, or any rule. Days already ridden this week count. In an easy-volume recovery week the
 * light key session's spare time is easy riding too. */
function fillWeek<T extends Session>(planIn: T[], ctx: ValidationContext, week: SkeletonWeek, changeable: (s: Session) => boolean): T[] {
  let plan = planIn;
  const ws = week.start;
  const inWeek = (d: string) => d >= ws && d <= addDays(ws, 6);
  const targetMin = week.targetHours * 60;
  const done = ctx.history.filter((h) => inWeek(h.date) && h.date < ctx.today).reduce((t, h) => t + h.minutes, 0);
  const events = ctx.events.filter((e) => inWeek(e.date) && e.date >= ctx.today).reduce((t, e) => t + e.expectedMinutes, 0);
  const total = () => done + events + plan.filter((s) => inWeek(s.date) && s.date >= ctx.today).reduce((t, s) => t + minutesOf(s.libraryId, s.params), 0);
  // When the week is fitted to the rider's time, a day with time but no ride (and no event) gets an
  // endurance ride; one easy or rest day always stays (rule 5).
  for (const date of week.recommendedHours !== undefined ? range(ws, 7) : []) {
    if (date < ctx.today || plan.some((s) => s.date === date) || ctx.events.some((e) => e.date === date) || total() >= targetMin - 20) continue;
    const mins = Math.floor(Math.min(ctx.availability[date] ?? 0, 90, targetMin - total()) / 15) * 15;
    const ride = { date, slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: mins }, reason: "Steady endurance in the time you have: easy volume that supports the key sessions." + evidenceNote("z2-endurance") } as unknown as T;
    if (mins < 45 || !changeable(ride)) continue;
    const trial = [...plan, ride];
    if (noWorse(trial, failKeys(plan, ctx), ctx)) plan = trial;
  }
  // When fitted to the rider's time, the week's recovery ride fills its slot (still all easy).
  if (week.recommendedHours !== undefined) {
    plan = plan.map((s) => {
      if (!inWeek(s.date) || !changeable(s) || s.libraryId !== "recovery-spin") return s;
      const room = week.fullHours !== undefined ? (s.params.minutes ?? 0) + Math.max(0, targetMin - total()) : Infinity;
      const m = Math.min(LIBRARY_BY_ID["recovery-spin"]!.params.minutes!.max, Math.floor(Math.min(room, ctx.availability[s.date] ?? 0) / 5) * 5);
      return m > (s.params.minutes ?? 0) ? { ...s, params: { ...s.params, minutes: m } } : s;
    });
  }
  const grow = (longOnly: boolean) => {
    for (let guard = 0; guard < 40; guard++) {
      if (total() >= targetMin - 20) break;
      const days = plan.filter((s) => inWeek(s.date) && s.date >= ctx.today);
      const longest = Math.max(0, ...days.map((s) => minutesOf(s.libraryId, s.params)));
      const stretchable = days
        .filter((s) => changeable(s) && LIBRARY_BY_ID[s.libraryId]?.energySystem === "endurance" && typeof s.params.minutes === "number")
        .sort((a, b) => minutesOf(b.libraryId, b.params) - minutesOf(a.libraryId, a.params));
      const before = failKeys(plan, ctx);
      let grew = false;
      for (const day of stretchable) {
        const mins = minutesOf(day.libraryId, day.params);
        const cap = Math.min(ctx.availability[day.date] ?? 0, mins === longest ? Math.max(week.longRideMin ?? 180, mins) : longest);
        if (mins + 15 > cap || (longOnly && mins !== longest)) continue;
        const grown = { ...day, params: { ...day.params, minutes: day.params.minutes! + 15 } };
        const trial = plan.map((s) => (s === day ? grown : s));
        if (noWorse(trial, before, ctx)) {
          plan = trial;
          grew = true;
          break;
        }
      }
      if (!grew) break;
    }
  };
  // The long ride first (durability), then key days, then the other endurance rides.
  grow(true);
  {
    const keys = plan.filter((s) => inWeek(s.date) && changeable(s) && LIBRARY_BY_ID[s.libraryId]?.isKey && !s.params.extend_min && LIBRARY_BY_ID[s.libraryId]?.energySystem !== "endurance");
    for (const day of keys) {
      const left = Math.min(targetMin - total(), keyRoom(day, plan, week));
      // To the nearest 5 minutes, so a 62-minute session in a 90-minute slot rides 90.
      const add = Math.floor(Math.min((ctx.availability[day.date] ?? 0) - minutesOf(day.libraryId, day.params), left, 120) / 5) * 5;
      if (add < 10) continue;
      const before = failKeys(plan, ctx);
      for (const a of [add, add - 15, add - 30].filter((x) => x >= 10)) {
        const trial = plan.map((s) => (s === day ? { ...day, params: { ...day.params, extend_min: a } } : s));
        if (noWorse(trial, before, ctx)) {
          plan = trial;
          break;
        }
      }
    }
  }
  grow(false);
  return plan;
}

/** Tempo sessions from longest to shortest, so the ride keeps most of its time. */
const TEMPO_OPTIONS: { libraryId: string; params: Params }[] = [
  { libraryId: "tempo-long", params: { reps: 2, rep_min: 40 } },
  { libraryId: "tempo-long", params: { reps: 2, rep_min: 30 } },
  { libraryId: "tempo-long", params: { reps: 2, rep_min: 25 } },
  { libraryId: "tempo", params: { reps: 3, rep_min: 15, rest_min: 5 } },
  { libraryId: "tempo", params: { reps: 3, rep_min: 10, rest_min: 5 } },
];

