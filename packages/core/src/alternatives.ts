// Ride alternatives for one day: similar load, easier, or dialled up. Every option fits the day's
// available time and keeps the whole plan valid, so picking one can go straight to commit.

import { describeWorkout } from "./describe";
import { buildSession, LIBRARY, resolveParams, sessionTitle } from "./library";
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
      if (current && e.id === current.libraryId && JSON.stringify(params) === JSON.stringify(current.params)) continue;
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
