// Session level vs the rider's level for that week (progression.ts), for the Adjust tab and the
// "out of step" card on Plan.
import { LIBRARY_BY_ID, paramsForLevel, sessionLevel, type System, targetLevel, weekStart } from "@coach/core";
import type { App } from "./state";

export interface LevelCheck {
  system: System;
  level: number;
  target: number;
  rider: number;
  /** Parameters that match the target level within the day's time, if any. */
  matched: Record<string, number> | null;
}

export function levelCheck(app: App, date: string): LevelCheck | null {
  const s = app.derived.horizon.find((d) => d.date === date)?.sessions[0];
  if (!s || !LIBRARY_BY_ID[s.libraryId]?.isKey) return null;
  const lv = sessionLevel(s.libraryId, s.params);
  if (!lv) return null;
  const wk = app.derived.skeleton.find((w) => w.start === weekStart(date));
  const rider = app.levels[lv.system];
  const target = Math.round(targetLevel(rider, wk?.type ?? "base") * 10) / 10;
  return { system: lv.system, level: lv.level, target, rider, matched: paramsForLevel(s.libraryId, target, app.derived.ctx.availability[date] ?? Infinity) };
}

/** Key sessions in the next fortnight whose dose is a full level or more away from the target. */
export function outOfStep(app: App): { date: string; check: LevelCheck }[] {
  return app.derived.horizon
    .filter((d) => d.date >= app.derived.today)
    .map((d) => ({ date: d.date, check: levelCheck(app, d.date) }))
    .filter((x): x is { date: string; check: LevelCheck } => Boolean(x.check && x.check.matched && Math.abs(x.check.level - x.check.target) >= 1));
}
