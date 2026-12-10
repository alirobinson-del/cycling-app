// Ride alternatives for one day: similar load, easier, or dialled up. Every option fits the day's
// available time and keeps the whole plan valid, so picking one can go straight to commit.

import { describeWorkout } from "./describe";
import { buildSession, LIBRARY, resolveParams, sameParams, sessionTitle } from "./library";
import { type Levels, paramsForLevel, systemOf, targetLevel } from "./progression";
import { fitRamp } from "./fitday";
import { addDays, weekStart } from "./dates";
import type { WeekType } from "./types";
import { summarise } from "./metrics";
import type { Params } from "./types";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";

export type AltGroup = "similar" | "easier" | "harder";

export interface Alternative {
  libraryId: string | null; // null = rest day
  params: Params;
  name: string;
  headline: string;
  minutes: number;
  tss: number;
  zone: number;
  group: AltGroup;
  isKey: boolean;
}

/** A few parameter settings per session: its default, a shorter and a longer/harder one. */
function variants(id: string): Params[] {
  const e = LIBRARY.find((x) => x.id === id)!;
  const keys = Object.keys(e.params);
  if (keys.length === 0) return [{}];
  const def = resolveParams(e, {});
  const out: Params[] = [def];
  const lo: Params = { ...def };
  const hi: Params = { ...def };
  for (const k of keys) {
    const p = e.params[k]!;
    const step = Math.max(1, Math.round((p.max - p.min) / 3));
    lo[k] = Math.max(p.min, def[k]! - step);
    hi[k] = Math.min(p.max, def[k]! + step);
  }
  out.push(lo, hi);
  // Endurance-type sessions: offer time-based variants across the range.
  if (keys.length === 1 && keys[0] === "minutes") {
    const p = e.params.minutes!;
    for (let m = p.min; m <= p.max; m += 15) out.push({ minutes: m });
  }
  const seen = new Set<string>();
  return out.filter((x) => {
    const k = JSON.stringify(x);
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

export function alternativesFor(
  date: string,
  plan: PlannedSessionInput[],
  ctx: ValidationContext,
  ftp: number,
  opts: { perGroup?: number } = {},
): Record<AltGroup, Alternative[]> {
  const perGroup = opts.perGroup ?? 8;
  const current = plan.find((s) => s.date === date);
  const currentTss = current ? summarise(buildSession(current.libraryId, current.params)).tss : 0;
  const currentKey = current ? Boolean(LIBRARY.find((e) => e.id === current.libraryId)?.isKey) : false;
  const avail = ctx.availability[date] ?? 0;
  const others = plan.filter((s) => s.date !== date);
  const slot = current?.slot ?? "morning";
  const groups: Record<AltGroup, Alternative[]> = { similar: [], easier: [], harder: [] };

  for (const e of LIBRARY) {
    if (e.energySystem === "test" || e.id === "openers") continue; // tests and race openers are planned, not swapped in
    for (const params of variants(e.id)) {
      if (current && e.id === current.libraryId && sameParams(params, current.params)) continue;
      const w = buildSession(e.id, params);
      const load = summarise(w);
      if (load.minutes > avail) continue;
      if (!validate([...others, { date, slot, libraryId: e.id, params }], ctx).ok) continue;
      // Group by intensity first (key vs supporting ride), then by load.
      const ratio = currentTss > 0 ? load.tss / currentTss : 1;
      let group: AltGroup;
      if (e.isKey && !currentKey) group = "harder";
      else if (!e.isKey && currentKey) group = "easier";
      else group = ratio > 1.15 ? "harder" : ratio < 0.85 ? "easier" : "similar";
      const d = describeWorkout(w, ftp);
      groups[group].push({ libraryId: e.id, params, name: sessionTitle(e.id, params), headline: d.headline, minutes: Math.round(load.minutes), tss: Math.round(load.tss), zone: d.zone, group, isKey: e.isKey });
    }
  }


  // Closest to the planned load first for "similar"; one entry per session type, best variant.
  const pick = (xs: Alternative[], score: (a: Alternative) => number) => {
    const best = new Map<string, Alternative>();
    for (const a of [...xs].sort((x, y) => score(x) - score(y))) if (!best.has(a.libraryId ?? a.name)) best.set(a.libraryId ?? a.name, a);
    return [...best.values()].slice(0, perGroup);
  };
  return {
    similar: pick(groups.similar, (a) => Math.abs(a.tss - currentTss)),
    // Rest is always the last easier option when the plan stays valid without this ride.
    easier: [
      ...pick(groups.easier, (a) => currentTss - a.tss),
      ...(current && validate(others, ctx).ok ? [{ libraryId: null, params: {}, name: "Rest day", headline: "No ride. Recovery is training too.", minutes: 0, tss: 0, zone: 1, group: "easier" as const, isKey: false }] : []),
    ],
    harder: pick(groups.harder, (a) => -a.tss), // biggest stimulus first
  };
}

// ---------------------------------------------------------------------------------------------
// The full ride menu for Edit day: every session in the library, grouped by what it trains, each
// sized to the rider's level and the time they have, and marked as available or not (and why).

export type MenuGroupId = "recovery" | "endurance" | "tempo" | "threshold" | "vo2" | "anaerobic";
export const MENU_GROUPS: { id: MenuGroupId; label: string; blurb: string }[] = [
  { id: "recovery", label: "Recovery", blurb: "Very easy spins" },
  { id: "endurance", label: "Endurance", blurb: "Zone 2 and long rides" },
  { id: "tempo", label: "Tempo & sweet spot", blurb: "Steady, comfortably hard" },
  { id: "threshold", label: "Threshold & race pace", blurb: "Raise FTP" },
  { id: "vo2", label: "VO2max", blurb: "Hard 30 s to 6 min reps" },
  { id: "anaerobic", label: "Anaerobic & sprints", blurb: "Short, maximal" },
];

export interface MenuItem {
  libraryId: string;
  params: Params;
  name: string;
  headline: string;
  minutes: number;
  tss: number;
  isKey: boolean;
  current: boolean;
  /** Undefined when it can be picked; otherwise why not, in plain words. */
  blocked?: string;
}

export interface MenuInput {
  date: string;
  /** Time the rider has that day. */
  minutes: number;
  plan: PlannedSessionInput[];
  ctx: ValidationContext;
  ftp: number;
  levels: Levels;
  weekType: WeekType;
}

const groupOf = (es: string): MenuGroupId | null =>
  es === "recovery" ? "recovery" : es === "endurance" ? "endurance" : es === "tempo" ? "tempo" : es === "threshold" || es === "race_pace" ? "threshold" : es === "vo2" ? "vo2" : es === "anaerobic" || es === "sprint" ? "anaerobic" : null;

/** Rule messages in the rider's terms (the validator's wording is for the planner). */
function plainReason(f: { rule: number; message: string }): string {
  switch (f.rule) {
    case 2: return "Your form is too low for more load right now";
    case 3: return "This week already has its hard sessions";
    case 7: return "Hard session the day before or after";
    case 8: return "Too close to a leg session (gym or other training)";
    case 12: return "Not while a health flag is on";
    case 6: return "Would take this week over its safe volume";
    case 9: case 10: return "Too much for a recovery or taper week";
    case 11: return "This week needs one ride of 3 h or more";
    case 5: return "This week would have no easy day";
    default: return f.message;
  }
}

/** Parameters for a session on this day: key sessions at the rider's level within the time;
 * time-based rides filling the time (to the session's limits); others at their default. */
function sizeFor(id: string, minutes: number, levels: Levels, weekType: WeekType): Params {
  const e = LIBRARY.find((x) => x.id === id)!;
  const sys = systemOf(e.energySystem);
  if (e.isKey && sys) return paramsForLevel(id, targetLevel(levels[sys], weekType), minutes) ?? resolveParams(e, {});
  const p = e.params.minutes;
  const def = resolveParams(e, {});
  if (p && Object.keys(e.params).length === 1) return { minutes: Math.max(p.min, Math.min(p.max, Math.floor(minutes / 15) * 15)) };
  return def;
}

/** The plan with the rider's ride on its day. A ride that leaves this week shorter can push next
 * week over the 10% ramp cap; the later weeks' easy rides are trimmed to fit (as the rebalance
 * after a swap would), so that never blocks the rider's choice. */
export function withRide<T extends PlannedSessionInput>(others: T[], ride: T | null, ctx: ValidationContext): T[] {
  const plan = ride ? [...others, ride] : [...others];
  const day = ride?.date ?? null;
  if (!day) return plan;
  const later = plan.map((s) => s.date).filter((d) => d > addDays(weekStart(day), 6));
  return later.length ? fitRamp(plan, ctx, later) : plan;
}

export function rideMenu(input: MenuInput): { id: MenuGroupId; label: string; blurb: string; items: MenuItem[] }[] {
  const { date, minutes, plan, ftp } = input;
  const ctx = { ...input.ctx, availability: { ...input.ctx.availability, [date]: minutes } };
  const current = plan.find((s) => s.date === date);
  const others = plan.filter((s) => s.date !== date);
  const slot = current?.slot ?? "morning";
  const items = new Map<MenuGroupId, MenuItem[]>();
  for (const e of LIBRARY) {
    if (e.energySystem === "test" || e.id === "openers") continue;
    const g = groupOf(e.energySystem);
    if (!g) continue;
    const isCurrent = current?.libraryId === e.id;
    const params = isCurrent ? current!.params : sizeFor(e.id, minutes, input.levels, input.weekType);
    const w = buildSession(e.id, params);
    const load = summarise(w);
    let blocked: string | undefined;
    if (load.minutes > minutes + 0.5) blocked = `Needs ${Math.ceil(load.minutes)} min`;
    else {
      const fail = validate(withRide(others, { date, slot, libraryId: e.id, params }, ctx), ctx).findings.find((f) => f.severity === "fail");
      if (fail) blocked = plainReason(fail);
    }
    const d = describeWorkout(w, ftp);
    const item: MenuItem = { libraryId: e.id, params, name: sessionTitle(e.id, params), headline: d.headline, minutes: Math.round(load.minutes), tss: Math.round(load.tss), isKey: e.isKey, current: isCurrent, ...(blocked ? { blocked } : {}) };
    items.set(g, [...(items.get(g) ?? []), item]);
  }
  // Available first, then shortest; the planned session at the top of its group.
  const order = (a: MenuItem, b: MenuItem) => Number(b.current) - Number(a.current) || Number(Boolean(a.blocked)) - Number(Boolean(b.blocked)) || a.minutes - b.minutes;
  return MENU_GROUPS.map((g) => ({ ...g, items: (items.get(g.id) ?? []).sort(order) })).filter((g) => g.items.length > 0);
}
