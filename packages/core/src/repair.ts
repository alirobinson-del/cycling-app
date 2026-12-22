// Small plan changes made by code, not by the AI planner: mending a plan that real life has bent,
// putting a missed key session back, rebalancing after a swap, and placing the FTP check. Each
// change is kept only if the plan passes at least the rules it passed before.

import { addDays, range, weekStart } from "./dates";
import { PURPOSE } from "./describe";
import { fitRamp } from "./fitday";
import { buildSession, clampParams, LIBRARY_BY_ID } from "./library";
import { summarise } from "./metrics";
import { blockedForKey, keyPreference } from "./planner";
import { type Levels, paramsForLevel, systemOf, targetLevel } from "./progression";
import { returnRamp, stageOn } from "./returning";
import { windowOn, taperWindows } from "./taper";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";

export type PlanSession = PlannedSessionInput & { reason?: string };

const isKey = (s: PlannedSessionInput) => Boolean(LIBRARY_BY_ID[s.libraryId]?.isKey);
const minutesOf = (s: PlannedSessionInput) => summarise(buildSession(s.libraryId, s.params)).minutes;
const fails = (plan: PlannedSessionInput[], ctx: ValidationContext) => validate(plan, ctx).findings.filter((f) => f.severity === "fail");
const byDate = <T extends PlanSession>(plan: T[]) => [...plan].sort((a, b) => a.date.localeCompare(b.date));

function easy(s: PlanSession, minutes: number, reason: string): PlanSession | null {
  const m = Math.floor(minutes / 5) * 5;
  if (m < 30) return null;
  const libraryId = m < 45 ? "recovery-spin" : "z2-endurance";
  return { date: s.date, slot: s.slot, libraryId, params: clampParams(libraryId, { minutes: m }), reason };
}

/** Mend a plan with the fewest changes: easier, shorter or rest, one open day at a time, always the
 * change that clears most failures. Days outside `open` never change. The caller validates. */
export function repairPlan(planIn: PlanSession[], ctx: ValidationContext, open: string[]): PlanSession[] {
  let plan = byDate(fitRamp(planIn, ctx, open));
  for (let step = 0; step < 14; step++) {
    const now = fails(plan, ctx).length;
    if (now === 0) break;
    let best: { plan: PlanSession[]; left: number; lost: number } | null = null;
    for (const s of plan) {
      if (!open.includes(s.date) || s.date < ctx.today) continue;
      const mins = minutesOf(s);
      const cap = Math.min(mins, ctx.availability[s.date] ?? 0);
      const note = "Eased to keep the week within your recovery limits.";
      const options: (PlanSession | null)[] = [
        easy(s, cap, note),
        easy(s, cap * 0.7, note),
        cap >= 30 ? { date: s.date, slot: s.slot, libraryId: "recovery-spin", params: clampParams("recovery-spin", { minutes: Math.min(cap, 60) }), reason: note } : null,
        null, // rest
      ];
      for (const o of options) {
        const trial = plan.flatMap((x) => (x === s ? (o ? [o] : []) : [x]));
        const left = fails(trial, ctx).length;
        // Fewest failures left; then the least riding lost, a key session counting as two hours.
        const lost = mins - (o ? minutesOf(o) : 0) + (isKey(s) ? 120 : 0);
        if (left < now && (!best || left < best.left || (left === best.left && lost < best.lost))) best = { plan: trial, left, lost };
      }
    }
    if (!best) break;
    plan = best.plan;
  }
  return plan;
}

/** Put a key session on the best open day (spacing, gym, time), in place of easy riding, sized to the
 * rider's level. Returns null if it fits nowhere, and the plan stays as it is. */
export function placeKey(plan: PlanSession[], ctx: ValidationContext, libraryId: string, opts: { open: string[]; levels?: Levels; reason: string; params?: Record<string, number> }): { plan: PlanSession[]; date: string } | null {
  const entry = LIBRARY_BY_ID[libraryId];
  if (!entry) return null;
  const sys = systemOf(entry.energySystem);
  const av = (d: string) => ctx.availability[d] ?? 0;
  const before = new Set(fails(plan, ctx).map((f) => `${f.rule}|${f.date ?? ""}`));
  const windows = taperWindows(ctx.skeleton, ctx.events);
  const races = new Set(ctx.events.map((e) => e.date));
  const dates = opts.open
    .filter((d) => d >= ctx.today && av(d) >= 45 && !races.has(d) && !windowOn(windows, d) && !blockedForKey(d, ctx.gymDays) && !plan.some((s) => s.date === d && isKey(s)))
    .sort((a, b) => weekStart(a).localeCompare(weekStart(b)) || keyPreference(a, "A", ctx.gymDays, av) - keyPreference(b, "A", ctx.gymDays, av));
  for (const date of dates) {
    const type = ctx.skeleton.find((w) => w.start === weekStart(date))?.type ?? "base";
    const params = opts.levels && sys ? paramsForLevel(libraryId, targetLevel(opts.levels[sys], type), av(date)) : (opts.params ?? {});
    if (!params) continue;
    const session: PlanSession = { date, slot: "morning", libraryId, params, reason: opts.reason };
    if (minutesOf(session) > av(date)) continue;
    const was = plan.find((s) => s.date === date);
    // Easy riding makes up the rest of the time the day had.
    const spare = was ? Math.min(120, Math.floor((minutesOf(was) - minutesOf(session)) / 15) * 15) : 0;
    const base = byDate([...plan.filter((s) => s.date !== date), session]);
    const longer = spare >= 30 ? base.map((s) => (s === session ? { ...session, params: { ...session.params, extend_min: spare } } : s)) : null;
    const ok = (p: PlanSession[]) => fails(p, ctx).every((f) => before.has(`${f.rule}|${f.date ?? ""}`));
    if (longer && ok(longer)) return { plan: longer, date };
    if (ok(base)) return { plan: base, date };
  }
  return null;
}

/** After the rider changes a day: a key session they dropped goes back in the same week if it fits;
 * one they added means another eases, so the week keeps its number of key sessions; then any rule the
 * change broke is mended. Only `open` days move. */
export function rebalance(planIn: PlanSession[], ctx: ValidationContext, input: { date: string; dropped?: { libraryId: string; params: Record<string, number> }; added?: boolean; open: string[]; levels?: Levels }): PlanSession[] {
  const ws = weekStart(input.date);
  let plan = byDate(planIn);
  const week = ctx.skeleton.find((w) => w.start === ws);
  if (input.dropped) {
    const open = input.open.filter((d) => weekStart(d) === ws);
    plan = placeKey(plan, ctx, input.dropped.libraryId, { open, params: input.dropped.params, reason: "Moved from the day you changed, so the week keeps its key session.", ...(input.levels ? { levels: input.levels } : {}) })?.plan ?? plan;
  } else if (input.added && week) {
    const done = ctx.history.filter((h) => weekStart(h.date) === ws && h.hadKey).length + ctx.events.filter((e) => weekStart(e.date) === ws && (e.kind === "race" || e.priority === "key")).length;
    const keys = plan.filter((s) => weekStart(s.date) === ws && isKey(s));
    const next = keys.find((s) => s.date !== input.date && input.open.includes(s.date));
    if (next && done + keys.length > week.keyDefault) {
      const swap = easy(next, minutesOf(next), "Easy now, because you moved a hard session into this week.");
      const trial = plan.flatMap((s) => (s === next ? (swap ? [swap] : []) : [s]));
      if (fails(trial, ctx).length <= fails(plan, ctx).length) plan = trial;
    }
  }
  return fails(plan, ctx).length ? repairPlan(plan, ctx, input.open) : plan;
}

export const FTP_CHECK = "ftp-test-20";
/** Fewest days between FTP checks. */
export const FTP_CHECK_GAP = 28;

/** An FTP check in place of one key session, when recent riding can't say what FTP is (`stale`) and
 * the last check was four or more weeks ago. Never while flagged or returning, before a race, or on
 * an amber or red day. Only days from the second week on, so it is seen coming. */
export function placeFtpCheck(plan: PlanSession[], ctx: ValidationContext, input: { stale: boolean; lastCheck?: string | null; open: string[] }): PlanSession[] {
  if (!input.stale || ctx.healthFlags.some((f) => !f.clearedAt)) return plan;
  if (plan.some((s) => s.libraryId === FTP_CHECK)) return plan;
  if (input.lastCheck && input.lastCheck > addDays(ctx.today, -FTP_CHECK_GAP)) return plan;
  if (ctx.readiness && ctx.readiness.state !== "green") return plan;
  const ramp = returnRamp(ctx.healthFlags, ctx.today);
  const type = (d: string) => ctx.skeleton.find((w) => w.start === weekStart(d))?.type ?? "base";
  const before = new Set(fails(plan, ctx).map((f) => `${f.rule}|${f.date ?? ""}`));
  const key = byDate(plan).filter((s) => isKey(s) && input.open.includes(s.date) && s.date >= addDays(ctx.today, 3) && stageOn(ramp, s.date) === null && !["taper", "race"].includes(type(s.date)));
  for (const s of key) {
    const test: PlanSession = { date: s.date, slot: s.slot, libraryId: FTP_CHECK, params: {}, reason: PURPOSE[FTP_CHECK]?.why ?? "Your FTP hasn't been tested by a hard effort in weeks, and every target is set from it." };
    if (minutesOf(test) > (ctx.availability[s.date] ?? 0)) continue;
    const trial = plan.map((x) => (x === s ? test : x));
    if (fails(trial, ctx).every((f) => before.has(`${f.rule}|${f.date ?? ""}`))) return trial;
  }
  return plan;
}

/** Dates in the horizon that aren't already decided. */
export const openDates = (today: string, days: number, taken: string[]) => range(today, days).filter((d) => !taken.includes(d));
