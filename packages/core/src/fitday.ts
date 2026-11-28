// Edit day (JOIN-style): the rider says how much time they have; the app fits the best workout
// to it, at the rider's level, keeping the day's purpose (a key day stays a key day if a key
// session fits; otherwise it becomes the right easy ride). Every option is checked against the
// training rules with the rest of the plan.

import { buildSession, LIBRARY, LIBRARY_BY_ID } from "./library";
import { summarise } from "./metrics";
import { type Levels, paramsForLevel, sessionLevel, systemOf, targetLevel } from "./progression";
import type { Params, WeekType } from "./types";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";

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
}

export interface Fit {
  libraryId: string | null; // null = rest
  params: Params;
  minutes: number;
  note: string;
}

const minutesOf = (id: string, p: Params) => summarise(buildSession(id, p)).minutes;

function ok(f: Omit<Fit, "minutes" | "note">, input: FitInput): boolean {
  const ctx = { ...input.ctx, availability: { ...input.ctx.availability, [input.date]: input.minutes } };
  const plan = f.libraryId ? [...input.others, { date: input.date, slot: input.current?.slot ?? "morning", libraryId: f.libraryId, params: f.params }] : input.others;
  return validate(plan, ctx).ok;
}

/** Easy ride that fills the time: recovery under 45 min, endurance up to 3 h, long ride beyond. */
function easyFor(minutes: number, preferId?: string): { libraryId: string; params: Params } | null {
  const m = Math.floor(minutes / 15) * 15;
  if (m < 30) return null;
  if (m < 45) return { libraryId: "recovery-spin", params: { minutes: m } };
  const pref = preferId ? LIBRARY_BY_ID[preferId] : undefined;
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
          return { libraryId: f.id, params: f.p, minutes: Math.round(minutesOf(f.id, f.p)), note: same ? "Same session, sized to your time and level." : `${cur.name} doesn't fit, so a session training the same thing does.` };
        }
      }
    }
    const easy = easyFor(minutes);
    if (easy && ok(easy, input)) return { ...easy, minutes: Math.round(minutesOf(easy.libraryId, easy.params)), note: "Not enough time for the key session today, so an easy ride; the rest of the week is rebalanced to fit it back in." };
    return rest;
  }

  // An easy day (or a rest day you now want to ride): an easy ride that fills the time.
  const easy = easyFor(minutes, cur?.id);
  if (easy && ok(easy, input)) return { ...easy, minutes: Math.round(minutesOf(easy.libraryId, easy.params)), note: cur ? "Same easy ride, fitted to your time." : "An easy ride that fits your time." };
  return rest;
}
