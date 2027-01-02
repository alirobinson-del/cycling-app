// Edit day (JOIN-style): the rider says how much time they have; the app fits the best workout
// to it, at the rider's level, keeping the day's purpose (a key day stays a key day if a key
// session fits; otherwise it becomes the right easy ride). Every option is checked against the
// training rules with the rest of the plan.

import type { SkeletonWeek } from "./skeleton";
import { range, weekStart } from "./dates";
import { buildSession, LIBRARY, LIBRARY_BY_ID } from "./library";
import { summarise } from "./metrics";
import { type Levels, paramsForLevel, sessionLevel, systemOf, targetLevel } from "./progression";
import type { Params, WeekType } from "./types";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";
import { OUTDOOR_ONLY } from "./taper";

export interface FitInput {
  date: string;
  minutes: number;
  /** The session currently planned that day, if any. */
  current?: PlannedSessionInput;
  /** The rest of the plan (other days). */
  others: PlannedSessionInput[];
  ctx: ValidationContext;
  levels: Levels;
  weekType: WeekType;
  /** -1 easier, 0 as planned, +1 harder (key sessions only). */
  effort?: -1 | 0 | 1;
  /** Use the whole window: spare time after a key session becomes easy endurance. */
  fill?: boolean;
  /** Riding indoors on the trainer that day (true), outdoors (false), or as the context says. */
  indoor?: boolean;
}

export interface Fit {
  libraryId: string | null; // null = rest
  params: Params;
  minutes: number;
  note: string;
}

const minutesOf = (id: string, p: Params) => summarise(buildSession(id, p)).minutes;

/** The context with this day's time and, when given, where the rider rides. */
function dayCtx(input: FitInput): ValidationContext {
  const others = (input.ctx.indoorDays ?? []).filter((d) => d !== input.date);
  const indoor = input.indoor ?? (input.ctx.indoorDays ?? []).includes(input.date);
  return { ...input.ctx, availability: { ...input.ctx.availability, [input.date]: input.minutes }, indoorDays: indoor ? [...others, input.date] : others };
}
const indoorOn = (input: FitInput) => input.indoor ?? (input.ctx.indoorDays ?? []).includes(input.date);

function ok(f: Omit<Fit, "minutes" | "note">, input: FitInput): boolean {
  const ctx = dayCtx(input);
  const plan = f.libraryId ? [...input.others, { date: input.date, slot: input.current?.slot ?? "morning", libraryId: f.libraryId, params: f.params }] : input.others;
  return validate(plan, ctx).ok;
}

/** Easy ride that fills the time: recovery under 45 min, endurance up to 3 h, long ride beyond
 * (indoors, steady endurance of up to 3 h: long-ride formats are for the road). */
function easyFor(minutes: number, preferId?: string, indoor = false): { libraryId: string; params: Params } | null {
  const m = Math.floor(minutes / 15) * 15;
  if (m < 30) return null;
  if (m < 45) return { libraryId: "recovery-spin", params: { minutes: m } };
  if (indoor && m > 180) return { libraryId: "z2-endurance", params: { minutes: 180 } };
  const pref = preferId && !(indoor && OUTDOOR_ONLY(preferId)) ? LIBRARY_BY_ID[preferId] : undefined;
  if (pref && !pref.isKey && pref.params.minutes && m >= pref.params.minutes.min && m <= pref.params.minutes.max) return { libraryId: pref.id, params: { minutes: m } };
  if (m <= 180) return { libraryId: "z2-endurance", params: { minutes: m } };
  return { libraryId: "long-ride", params: { minutes: Math.min(300, m) } };
}

export function fitDay(input: FitInput): Fit {
  const { minutes, current } = input;
  const rest: Fit = { libraryId: null, params: {}, minutes: 0, note: "Rest day." };
  if (minutes < 30) return rest;
  const cur = current ? LIBRARY_BY_ID[current.libraryId] : undefined;

  // A key day: keep the session if it fits at the rider's level; else another session that
  // trains the same system; the effort setting shifts the target level by about a level.
  if (cur?.isKey) {
    const sys = systemOf(cur.energySystem);
    if (sys) {
      const target = targetLevel(input.levels[sys], input.weekType) + (input.effort ?? 0) * 0.8;
      const candidates = [cur.id, ...LIBRARY.filter((e) => e.isKey && e.id !== cur.id && systemOf(e.energySystem) === sys).map((e) => e.id)];
      const fits = candidates
        .map((id) => ({ id, p: paramsForLevel(id, target, minutes) }))
        .filter((x): x is { id: string; p: Params } => x.p !== null)
        .map((x) => ({ ...x, gap: Math.abs((sessionLevel(x.id, x.p)?.level ?? 0) - target) + (x.id === cur.id ? 0 : 0.6) }))
        .sort((a, b) => a.gap - b.gap);
      for (const f of fits) {
        if (ok({ libraryId: f.id, params: f.p }, input)) {
          const same = f.id === cur.id;
          const base = same ? "Same session, sized to your time and level." : `${cur.name} doesn't fit, so a session training the same thing does.`;
          // Ride longer: the spare time as easy endurance after the intervals.
          const spare = Math.floor((minutes - minutesOf(f.id, f.p)) / 15) * 15;
          if (input.fill && spare >= 20) {
            const p = { ...f.p, extend_min: Math.min(180, spare) };
            if (ok({ libraryId: f.id, params: p }, input)) return { libraryId: f.id, params: p, minutes: Math.round(minutesOf(f.id, p)), note: `${base} Plus ${Math.min(180, spare)} min easy endurance to use your time.` };
          }
          return { libraryId: f.id, params: f.p, minutes: Math.round(minutesOf(f.id, f.p)), note: base };
        }
      }
    }
    const easy = easyFor(minutes, undefined, indoorOn(input));
    if (easy && ok(easy, input)) return { ...easy, minutes: Math.round(minutesOf(easy.libraryId, easy.params)), note: "Not enough time for the key session today, so an easy ride; the rest of the week is rebalanced to fit it back in." };
    return rest;
  }

  // An easy day (or a rest day you now want to ride): an easy ride that fills the time.
  const easy = easyFor(minutes, cur?.id, indoorOn(input));
  const indoorSwap = cur && easy && easy.libraryId !== cur.id && indoorOn(input) && OUTDOOR_ONLY(cur.id);
  if (easy && ok(easy, input)) return { ...easy, minutes: Math.round(minutesOf(easy.libraryId, easy.params)), note: indoorSwap ? `${cur!.name} is a road ride, so steady endurance on the trainer.` : cur ? "Same easy ride, fitted to your time." : "An easy ride that fits your time." };
  return rest;
}

export type ReportedKind = "easy" | "tempo" | "threshold" | "vo2" | "sprints" | "race";
export const REPORTED_KINDS: { kind: ReportedKind; label: string }[] = [
  { kind: "easy", label: "Easy or endurance" },
  { kind: "tempo", label: "Tempo or sweet spot" },
  { kind: "threshold", label: "Threshold efforts" },
  { kind: "vo2", label: "VO2 or hard intervals" },
  { kind: "sprints", label: "Sprints" },
  { kind: "race", label: "Race or fast group ride" },
];

/** The library session that best stands for a ride the rider reports, so the plan's record, the
 * key-session spacing and the rebalance treat it like what was really ridden. */
export function reportedSession(kind: ReportedKind, minutes: number): { libraryId: string; params: Params } {
  const m = Math.round(minutes / 15) * 15;
  const clamp = (lo: number, hi: number) => Math.min(hi, Math.max(lo, m));
  switch (kind) {
    case "easy":
      return m <= 45 ? { libraryId: "recovery-spin", params: { minutes: clamp(30, 75) } } : m <= 180 ? { libraryId: "z2-endurance", params: { minutes: clamp(45, 180) } } : { libraryId: "long-ride", params: { minutes: clamp(150, 300) } };
    case "tempo":
      return { libraryId: "tempo-long", params: { reps: minutes >= 75 ? 2 : 1, rep_min: minutes >= 75 ? 30 : 25 } };
    case "threshold":
      return { libraryId: "threshold-2x20", params: {} };
    case "vo2":
      return { libraryId: "vo2-5x4", params: {} };
    case "sprints":
      return { libraryId: "sprints-short", params: {} };
    case "race":
      return { libraryId: "road-race-simulation", params: { minutes: clamp(75, 180) } };
  }
}

/** Bring loading weeks back under the 10% ramp cap (rule 6) without asking the planner again:
 * trim extra endurance first, then shorten non-key endurance rides in 15-minute steps (down to
 * the session's minimum), latest day first. Only days in `only` (if given) are touched. Returns
 * the trimmed plan; the caller validates it. */
export function fitRamp<T extends PlannedSessionInput>(plan: T[], ctx: ValidationContext, only?: string[], extensionsOnly = false): T[] {
  const out = plan.map((s) => ({ ...s, params: { ...s.params } }));
  const over = () => validate(out, ctx).findings.filter((f) => f.rule === 6 && f.severity === "fail" && f.message.startsWith("Week is")).map((f) => f.date!);
  const touchable = (s: T) => s.date >= ctx.today && (!only || only.includes(s.date));
  const stuck = new Set<string>(); // weeks with nothing left to trim: left for the planner
  for (let guard = 0; guard < 200; guard++) {
    const ws = over().find((w) => !stuck.has(w));
    if (!ws) break;
    const days = range(ws, 7);
    const inWeek = out.filter((s) => days.includes(s.date) && touchable(s)).sort((a, b) => b.date.localeCompare(a.date));
    const ext = inWeek.find((s) => (s.params.extend_min ?? 0) > 0);
    if (ext) {
      const v = (ext.params.extend_min ?? 0) - 15;
      if (v >= 20) ext.params.extend_min = v;
      else delete ext.params.extend_min;
      continue;
    }
    // Then the longest easy ride, keeping the long ride (rule 11) for last.
    const ride = extensionsOnly
      ? undefined
      : inWeek
          .filter((s) => !LIBRARY_BY_ID[s.libraryId]?.isKey && LIBRARY_BY_ID[s.libraryId]?.params.minutes)
          .map((s) => ({ s, spec: LIBRARY_BY_ID[s.libraryId]!.params.minutes!, m: s.params.minutes ?? LIBRARY_BY_ID[s.libraryId]!.params.minutes!.default, long: s.libraryId.startsWith("long-ride") }))
          .filter((x) => x.m - 15 >= x.spec.min)
          .sort((a, b) => Number(a.long) - Number(b.long) || b.m - a.m)[0];
    if (!ride) {
      stuck.add(ws);
      continue;
    }
    ride.s.params.minutes = ride.m - 15;
  }
  return out;
}

/** How much easy riding may follow a hard session when the week's hours are built from recent riding
 * (ridertype.ts): the hard day never becomes the week's longest ride by more than a 90-minute day,
 * so a small week isn't half spent on one day. No limit when the plan fills all the rider's time. */
export function keyRoom(key: PlannedSessionInput, plan: PlannedSessionInput[], week: SkeletonWeek): number {
  if (week.fullHours === undefined) return Infinity;
  const mins = (s: PlannedSessionInput) => summarise(buildSession(s.libraryId, s.params)).minutes;
  const longest = Math.max(0, ...plan.filter((s) => weekStart(s.date) === week.start && !LIBRARY_BY_ID[s.libraryId]?.isKey).map(mins));
  return Math.max(0, Math.max(90, longest) - mins(key));
}

/** Use spare time on key days (JOIN-style): in loading weeks below their hours target, a key
 * session with spare time that day gets easy endurance after its main set, up to the spare time,
 * the week's shortfall and two hours. The intervals don't change. Days in `only` (if given) are
 * the only ones touched (days already on the Bolt stay as they are), and only weeks the plan
 * covers in full (up to `until`) are extended. If the result breaks a
 * training rule, the plan is returned unchanged. */
export function extendKeyDays<T extends PlannedSessionInput>(plan: T[], ctx: ValidationContext, only?: string[], until?: string): T[] {
  const out = plan.map((s) => ({ ...s, params: { ...s.params } }));
  const minutes = (s: PlannedSessionInput) => summarise(buildSession(s.libraryId, s.params)).minutes;
  // The plan's last day (rest days have no session, so the caller passes the horizon's end).
  const end = until ?? out.map((s) => s.date).sort().at(-1) ?? ctx.today;
  const weeks = [...new Set(out.map((s) => weekStart(s.date)))];
  for (const ws of weeks) {
    const wk = ctx.skeleton.find((w) => w.start === ws);
    if (!wk || !["base", "build", "specialty"].includes(wk.type)) continue;
    const days = range(ws, 7);
    // Only weeks the plan covers to the end: in a week cut off by the horizon, the unplanned days
    // (often the weekend's long ride) would look like spare hours.
    if (days[6]! > end) continue;
    const planned = out.filter((s) => days.includes(s.date)).reduce((t, s) => t + minutes(s), 0);
    const ridden = days.filter((d) => d < ctx.today).reduce((t, d) => t + (ctx.history.find((h) => h.date === d)?.minutes ?? 0), 0);
    const events = ctx.events.filter((e) => days.includes(e.date)).reduce((t, e) => t + e.expectedMinutes, 0);
    let deficit = wk.targetHours * 60 - planned - ridden - events;
    const keys = out
      .filter((s) => days.includes(s.date) && s.date >= ctx.today && (!only || only.includes(s.date)) && LIBRARY_BY_ID[s.libraryId]?.isKey && !s.params.extend_min)
      .map((s) => ({ s, spare: (ctx.availability[s.date] ?? 0) - minutes(s) }))
      .sort((a, b) => b.spare - a.spare);
    for (const { s, spare } of keys) {
      const add = Math.floor(Math.min(spare, deficit, 120, keyRoom(s, out, wk)) / 15) * 15;
      if (add < 20) continue;
      s.params.extend_min = add;
      deficit -= add;
    }
  }
  // The block target can sit above the 10% ramp cap (e.g. after a light week): trim back to it.
  const capped = fitRamp(out, ctx, only, true);
  return validate(capped, ctx).ok ? capped : plan;
}
