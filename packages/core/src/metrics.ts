// Planned-session metrics used by the validator: minutes, TSS and the 3-zone split.
// Zones by %FTP (spec 4.3): low < 76, mid 76-95, high > 95.

import type { Workout } from "./types";
import { durationS, estimateTss } from "./workout";

export interface ZoneMinutes {
  low: number;
  mid: number;
  high: number;
}

export interface LoadSummary {
  minutes: number;
  tss: number;
  zones: ZoneMinutes;
}

export function zoneOf(pct: number): keyof ZoneMinutes {
  if (pct < 76) return "low";
  if (pct <= 95) return "mid";
  return "high";
}

export function summarise(w: Workout): LoadSummary {
  const zones: ZoneMinutes = { low: 0, mid: 0, high: 0 };
  for (const b of w.blocks) {
    for (const s of b.steps) {
      zones[zoneOf((s.lowPct + s.highPct) / 2)] += (b.repeat * s.durationS) / 60;
    }
  }
  return { minutes: durationS(w) / 60, tss: estimateTss(w), zones };
}

export function addLoad(a: LoadSummary, b: LoadSummary): LoadSummary {
  return {
    minutes: a.minutes + b.minutes,
    tss: a.tss + b.tss,
    zones: { low: a.zones.low + b.zones.low, mid: a.zones.mid + b.zones.mid, high: a.zones.high + b.zones.high },
  };
}

export const ZERO_LOAD: LoadSummary = { minutes: 0, tss: 0, zones: { low: 0, mid: 0, high: 0 } };

/** Intervals.icu-style fitness (CTL, 42-day) and fatigue (ATL, 7-day) after a day's TSS. */
export function stepFitness(ctl: number, atl: number, tss: number): { ctl: number; atl: number } {
  return { ctl: ctl + (tss - ctl) / 42, atl: atl + (tss - atl) / 7 };
}
