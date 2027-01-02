// The plan validator (spec 4.5 step 3 and section 7). Pure: validate(plan, context).
// Claude proposes; this decides. Nothing reaches Intervals.icu without ok === true.

import { addDays, daysBetween, range, weekStart } from "./dates";
import { LIBRARY_BY_ID, ParamError, resolveParams } from "./library";
import { addLoad, type LoadSummary, stepFitness, summarise, ZERO_LOAD } from "./metrics";
import type { Readiness } from "./readiness";
import { KEY_MAX_BY_TYPE, type SkeletonWeek, SPLIT_BY_TYPE } from "./skeleton";
import { type GymDay, type HealthFlag, legLoadOf, type Params, type Slot, type TrainingEvent, type WeekType } from "./types";
import { compileChecked, WorkoutError } from "./workout";
import { OUTDOOR_ONLY, taperWindows } from "./taper";
import { returnRamp, stageMinutes } from "./returning";

export interface PlannedSessionInput {
  date: string;
  slot: Slot;
  libraryId: string;
  params: Params;
}

export interface ActualDay {
  date: string;
  minutes: number;
  tss: number;
  hadKey: boolean;
  /** Estimated from the rider's own report (rides that never synced), not recorded. Counts for
   * volume and fitness, but day-by-day rules treat the day as unknown. */
  estimated?: boolean;
}

export interface ValidationContext {
  today: string;
  skeleton: SkeletonWeek[];
  /** Available minutes per date; missing dates mean unavailable. */
  availability: Record<string, number>;
  gymDays: GymDay[];
  events: TrainingEvent[];
  healthFlags: HealthFlag[];
  /** Completed days before `today` (at least the last 6 weeks). */
  history: ActualDay[];
  /** Fitness and fatigue at the start of `today` (from Intervals.icu). */
  ctl: number;
  atl: number;
  /** Fitness gain in a loading week worth a warning, from the rider's type (ridertype.ts); 5 without one.
   * Their planned hours stay under it; only a rider's own choices go over, up to the limit of 8. */
  maxRise?: number;
  /** Today's readiness (readiness.ts): amber turns the next key session into easy riding. */
  readiness?: Readiness;
  /** Days the rider will ride indoors on the trainer (rule 16). */
  indoorDays?: string[];
}

export type Severity = "fail" | "warn";

export interface Finding {
  rule: number;
  severity: Severity;
  date?: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  findings: Finding[];
}

interface DayLoad {
  date: string;
  load: LoadSummary;
  keys: number;
  energy: Set<string>;
  sessions: PlannedSessionInput[];
}

const EVENT_ZONES = { low: 0.55, mid: 0.25, high: 0.2 };

function isKeyEvent(e: TrainingEvent): boolean {
  return e.kind === "race" || e.priority === "key";
}

function eventLoad(e: TrainingEvent): LoadSummary {
  const m = e.expectedMinutes;
  return { minutes: m, tss: e.expectedTss, zones: { low: m * EVENT_ZONES.low, mid: m * EVENT_ZONES.mid, high: m * EVENT_ZONES.high } };
}

function skeletonWeekFor(ctx: ValidationContext, date: string): SkeletonWeek | undefined {
  const ws = weekStart(date);
  return ctx.skeleton.find((w) => w.start === ws);
}

const LOADING: WeekType[] = ["base", "build", "specialty"];
/** A ridden day at or under this load counts as the week's easy day (rule 5): about an hour of
 * easy commuting, or a 45-minute recovery spin with room to spare. */
export const EASY_DAY_TSS = 40;

/** Most recent loading week that starts before `ws` (the reference week, spec section 7). */
function referenceWeek(ctx: ValidationContext, ws: string): SkeletonWeek | undefined {
  return [...ctx.skeleton].filter((w) => w.start < ws && LOADING.includes(w.type)).pop();
}

export function validate(plan: PlannedSessionInput[], ctx: ValidationContext): ValidationResult {
  const findings: Finding[] = [];
  const fail = (rule: number, message: string, date?: string) => findings.push(date ? { rule, severity: "fail", message, date } : { rule, severity: "fail", message });
  const warn = (rule: number, message: string, date?: string) => findings.push(date ? { rule, severity: "warn", message, date } : { rule, severity: "warn", message });

  if (plan.length === 0) return { ok: true, findings };
  const dates = plan.map((s) => s.date).sort();
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  if (first < ctx.today) fail(0, `Plan contains a past date ${first}`);

  // Build per-day loads; rules 13 and 14 are checked while building.
  const days = new Map<string, DayLoad>();
  const day = (d: string): DayLoad => {
    let x = days.get(d);
    if (!x) {
      x = { date: d, load: ZERO_LOAD, keys: 0, energy: new Set(), sessions: [] };
      days.set(d, x);
    }
    return x;
  };
  for (const s of plan) {
    const entry = LIBRARY_BY_ID[s.libraryId];
    if (!entry) {
      fail(14, `Unknown session "${s.libraryId}"`, s.date);
      continue;
    }
    let params: Params;
    try {
      params = resolveParams(entry, s.params);
    } catch (e) {
      fail(14, (e as ParamError).message, s.date);
      continue;
    }
    const w = entry.build(params);
    try {
      compileChecked(w);
    } catch (e) {
      fail(13, `${entry.id}: ${(e as WorkoutError).message}`, s.date);
      continue;
    }
    const d = day(s.date);
    d.load = addLoad(d.load, summarise(w));
    if (entry.isKey) d.keys++;
    d.energy.add(entry.energySystem);
    d.sessions.push(s);
  }
  for (const e of ctx.events) {
    if (e.date < ctx.today || e.date > last) continue;
    const d = day(e.date);
    d.load = addLoad(d.load, eventLoad(e));
    if (isKeyEvent(e)) {
      d.keys++;
      d.energy.add(e.kind === "race" ? "race" : "group_ride_key");
    }
  }

  // The plan covers every day from today to its last date; a day with no session is a rest day.
  const span = range(ctx.today, daysBetween(ctx.today, last) + 1);
  const hist = new Map(ctx.history.map((h) => [h.date, h]));
  const minutesOn = (d: string) => days.get(d)?.load.minutes ?? hist.get(d)?.minutes ?? 0;
  const keysOn = (d: string) => days.get(d)?.keys ?? (hist.get(d)?.hadKey ? 1 : 0);
  const estimated = (d: string) => !days.has(d) && Boolean(hist.get(d)?.estimated);

  // Rule 6b: each day fits its available minutes.
  for (const d of span) {
    const m = days.get(d)?.load.minutes ?? 0;
    const plannedOnly = (days.get(d)?.sessions.length ?? 0) > 0;
    if (plannedOnly && m > (ctx.availability[d] ?? 0) + 1) fail(6, `Planned ${Math.round(m)} min but only ${ctx.availability[d] ?? 0} available`, d);
  }

  // Rule 7: no key sessions on consecutive days.
  for (const d of span) {
    if (keysOn(d) > 0 && keysOn(addDays(d, -1)) > 0) fail(7, "Key sessions on consecutive days", d);
  }

  // Rule 3 (rolling): at most 3 key sessions in any 7 days.
  for (const d of span) {
    const n = range(addDays(d, -6), 7).reduce((t, x) => t + keysOn(x), 0);
    if (n > 3) fail(3, `${n} key sessions in the 7 days to ${d}`, d);
  }

  // Rule 8: spacing around non-bike training, by how hard it is on the legs (legLoadOf).
  //   heavy (heavy-legs gym, a long run): that day and the next are easy; no sprints within 48 h,
  //     no VO2 or anaerobic work within 24 h; after a morning session the day's ride is easy.
  //   moderate (maintenance strength, an easy run): a morning session makes that day's ride easy;
  //     no sprints the next day. An evening session after a key ride is fine (hard days hard).
  //   light (upper body, a swim, a walk): no limit.
  for (const d of span) {
    const dl = days.get(d);
    if (!dl) continue;
    for (const g of ctx.gymDays) {
      const load = legLoadOf(g);
      if (load === "light") continue;
      const gap = daysBetween(g.date, d); // days after the session
      const morning = gap === 0 && g.time === "morning";
      const what = g.label ?? (g.kind && g.kind !== "strength" ? g.kind : "gym");
      if (load === "heavy") {
        if (morning && dl.keys > 0) fail(8, `Heavy-legs ${what} first today, so the ride must be easy`, d);
        if (gap === 1 && dl.keys > 0) fail(8, `Day after heavy-legs ${what} defaults to easy`, d);
        if (dl.energy.has("sprint") && (gap === 1 || gap === 2 || morning)) fail(8, `Sprints within 48 h after heavy-legs ${what}`, d);
        if ((dl.energy.has("vo2") || dl.energy.has("anaerobic")) && (gap === 1 || morning)) fail(8, `VO2 or anaerobic work within 24 h after heavy-legs ${what}`, d);
      } else {
        if (morning && dl.keys > 0) fail(8, `${what[0]!.toUpperCase()}${what.slice(1)} this morning, so the ride should be easy`, d);
        if (dl.energy.has("sprint") && (gap === 1 || morning)) fail(8, `Sprints the day after ${what}`, d);
      }
    }
  }
  const heavy = ctx.gymDays.filter((g) => legLoadOf(g) === "heavy" && !g.done);
  for (const e of ctx.events.filter((x) => x.kind === "race" && x.priority === "A")) {
    for (const g of heavy) {
      const before = daysBetween(g.date, e.date);
      if (before >= 0 && before <= 10) warn(8, `Heavy legs ${before} days before an A-race`, g.date);
    }
  }

  // Rule 15: taper days. Before another race, a mini-taper: nothing hard (openers the day before)
  // and about 70% of the time. Where the A-race taper starts mid-week, those days ride at the
  // taper's share. Judged on the days the plan covers.
  for (const w of taperWindows(ctx.skeleton, ctx.events)) {
    const wd = range(w.from, daysBetween(w.from, w.to) + 1).filter((d) => d >= ctx.today && d <= last);
    if (!wd.length) continue;
    // Before another race: easy riding only (no key session, no tempo), openers the day before.
    const hard = (x: PlannedSessionInput) => {
      if (x.libraryId === "openers") return false;
      if (LIBRARY_BY_ID[x.libraryId]?.isKey) return true;
      const z = summarise(LIBRARY_BY_ID[x.libraryId]!.build(resolveParams(LIBRARY_BY_ID[x.libraryId]!, x.params))).zones;
      return z.mid + z.high > 5;
    };
    if (w.keys === "openers") for (const d of wd) if ((days.get(d)?.sessions ?? []).some(hard)) fail(15, `Easy riding only in the ${daysBetween(w.from, w.to) + 1} days before ${w.name ?? "the race"}: openers the day before`, d);
    const planned = wd.reduce((t, d) => t + (days.get(d)?.sessions.length ? days.get(d)!.load.minutes : 0), 0);
    const allowed = w.share * wd.reduce((t, d) => t + (ctx.availability[d] ?? 0), 0);
    if (planned > allowed + 10) fail(15, `${Math.round(planned)} min in the ${w.kind === "A" ? "taper's first days" : `mini-taper before ${w.name ?? "the race"}`} (max ${Math.round(allowed)}, ${Math.round(w.share * 100)}% of your time)`, wd[0]);
  }

  // Rule 16: indoor days ride the trainer, so no long-ride or rolling-terrain formats.
  for (const d of ctx.indoorDays ?? []) {
    for (const x of days.get(d)?.sessions ?? []) if (OUTDOOR_ONLY(x.libraryId)) fail(16, `${LIBRARY_BY_ID[x.libraryId]?.name ?? x.libraryId} is a road ride; indoors, ride steady endurance or intervals`, d);
  }

  // Health freeze (rule 12): no key sessions and no load above the last completed week.
  const frozen = ctx.healthFlags.some((f) => !f.clearedAt);
  if (frozen) {
    const lastWeekTss = range(addDays(ctx.today, -7), 7).reduce((t, x) => t + (hist.get(x)?.tss ?? 0), 0);
    let plannedWeekTss = 0;
    for (const d of range(ctx.today, 7)) plannedWeekTss += days.get(d)?.load.tss ?? 0;
    for (const d of span) if ((days.get(d)?.keys ?? 0) > 0) fail(12, "Health flag active: no key sessions until cleared", d);
    if (plannedWeekTss > lastWeekTss + 1) fail(12, `Health flag active: planned load ${Math.round(plannedWeekTss)} exceeds last week's ${Math.round(lastWeekTss)}`);
  }

  // Rule 17: the graded return after a cleared flag (returning.ts): each seven-day stage has its own
  // key sessions, longest ride and riding time. Riding already done in the stage counts.
  const ramp = returnRamp(ctx.healthFlags, ctx.today);
  ramp?.stages.forEach((stage, i) => {
    const sd = range(addDays(ramp.from, i * 7), 7).filter((d) => d >= ctx.today && d <= last);
    if (!sd.length) return;
    const all = range(addDays(ramp.from, i * 7), 7);
    const keys = all.reduce((t, d) => t + keysOn(d), 0);
    const plannedKey = sd.filter((d) => (days.get(d)?.sessions ?? []).some((s) => LIBRARY_BY_ID[s.libraryId]?.isKey));
    if (plannedKey.length && keys > stage.keys) fail(17, stage.keys === 0 ? "Easy riding only in the first days back" : `${keys} key sessions in week ${i + 1} of your return (max ${stage.keys})`, plannedKey.at(-1)!);
    // The stage limit holds over any seven days, so sessions don't bunch where two stages meet.
    for (const d of sd) {
      if (!plannedKey.includes(d)) continue;
      const near = range(addDays(d, -6), 7).filter((x) => x >= ramp.from).reduce((t, x) => t + keysOn(x), 0);
      if (stage.keys > 0 && near > stage.keys) fail(17, `${near} key sessions in seven days of your return (max ${stage.keys})`, d);
    }
    for (const d of sd) for (const s of days.get(d)?.sessions ?? []) if (["vo2", "anaerobic", "sprint"].includes(LIBRARY_BY_ID[s.libraryId]?.energySystem ?? "") && stage.keys < 2) fail(17, "No sprints or VO2 work this early in your return", d);
    for (const d of sd) if ((days.get(d)?.sessions.length ?? 0) > 0 && days.get(d)!.load.minutes > stage.longest + 1) fail(17, `${Math.round(days.get(d)!.load.minutes)} min is long for week ${i + 1} of your return (max ${stage.longest})`, d);
    const planned = sd.reduce((t, d) => t + (days.get(d)?.sessions.length ? days.get(d)!.load.minutes : 0), 0);
    const ridden = all.filter((d) => d < ctx.today).reduce((t, d) => t + (hist.get(d)?.minutes ?? 0), 0);
    const allowed = Math.max(0, stageMinutes(ramp, i, ctx.skeleton) - ridden);
    if (planned > allowed + 10) fail(17, `${Math.round(planned)} min left in week ${i + 1} of your return (max ${Math.round(allowed)})`, sd[0]);
  });

  // Rule 2: projected form.
  let ctl = ctx.ctl;
  let atl = ctx.atl;
  const ctlByDate = new Map<string, number>();
  for (const d of range(ctx.today, daysBetween(ctx.today, last) + 1)) {
    const tsb = ctl - atl;
    const added = days.get(d)?.load.tss ?? 0;
    if (added > 0 && tsb < -30) fail(2, `Form ${tsb.toFixed(1)} is below −30, so no added load`, d);
    else if (added > 0 && tsb < -25) warn(2, `Form ${tsb.toFixed(1)} is below −25`, d);
    ({ ctl, atl } = stepFitness(ctl, atl, added));
    ctlByDate.set(d, ctl);
  }

  // Weekly rules on calendar weeks touched by the plan.
  const weekStarts = [...new Set(span.map(weekStart))];
  const weekMinutes = (ws: string) => range(ws, 7).reduce((t, x) => t + minutesOn(x), 0);
  let consecutiveAbove6 = 0;
  for (const ws of weekStarts) {
    const sk = skeletonWeekFor(ctx, ws);
    if (!sk) {
      fail(0, "No skeleton week covers this date", ws);
      continue;
    }
    const weekDays = range(ws, 7);
    const fullyKnown = weekDays.every((d) => d <= last);
    let load = ZERO_LOAD;
    for (const d of weekDays) if (days.has(d)) load = addLoad(load, days.get(d)!.load);
    const keys = weekDays.reduce((t, x) => t + keysOn(x), 0);

    // Rule 3: weekly key budget by week type.
    const keyMax = Math.min(KEY_MAX_BY_TYPE[sk.type], sk.keyMax ?? Infinity);
    // The rider type's lower limit is about what gets planned: hard riding already done, or a race
    // they've entered, is theirs to choose and doesn't make the rest of the week invalid.
    const plannedKeys = weekDays.some((d) => (days.get(d)?.sessions ?? []).some((s) => LIBRARY_BY_ID[s.libraryId]?.isKey));
    if (keys > keyMax && (plannedKeys || keys > KEY_MAX_BY_TYPE[sk.type])) fail(3, `${keys} hard sessions in a ${sk.type} week (max ${keyMax}${keyMax < KEY_MAX_BY_TYPE[sk.type] ? " for your rider type, which you can change in Settings" : ""})`, ws);

    // Rule 4: middle zone ≤ 25% and phase bands ±5 points.
    if (load.minutes > 0) {
      const pct = (m: number) => (100 * m) / load.minutes;
      const mid = pct(load.zones.mid);
      // Judged on weeks the plan covers in full. A week already under way only has its last
      // few days in the plan, where one threshold session can't fit any percentage rule.
      if (mid > 25) (ws >= ctx.today ? fail : warn)(4, `Middle zone ${mid.toFixed(0)}% of time (max 25%)`, ws);
      const target = sk.split ?? SPLIT_BY_TYPE[sk.type];
      if (target && fullyKnown) {
        for (const z of ["low", "mid", "high"] as const) {
          const v = pct(load.zones[z]);
          if (Math.abs(v - target[z]) > 7.5) warn(4, `${z} zone ${v.toFixed(0)}% vs target ${target[z]}%`, ws);
        }
      }
    }

    // Rule 5: one rest or very easy day per week.
    if (fullyKnown) {
      const easy = weekDays.some((d) => {
        if (estimated(d)) return true; // an unrecorded day may well have been easy
        const m = minutesOn(d);
        const dl = days.get(d);
        // A ridden day with little load was easy however long it took (e.g. commuting both ways
        // on a rest day: an hour of riding at about 35 TSS).
        const h = dl ? undefined : hist.get(d);
        if (h && !h.hadKey && h.tss <= EASY_DAY_TSS) return true;
        // Rest, or recovery riding only (any length: the rider uses their whole slot).
        return m === 0 || (dl !== undefined && keysOn(d) === 0 && [...dl.energy].every((e) => e === "recovery"));
      });
      if (!easy) fail(5, "No rest day or very easy day this week", ws);
    }

    // Rules 6, 9, 10: volume against the reference week.
    const ref = referenceWeek(ctx, ws);
    // Use the reference week's real volume only when every day of it is known (history or plan);
    // otherwise fall back to its skeleton target so a half-recorded week can't shrink the cap.
    const refKnown = ref ? range(ref.start, 7).every((d) => (d < ctx.today ? hist.has(d) : d <= last)) : false;
    // Never below the reference week's own target: a short week (illness, riding never synced)
    // doesn't cap the next one below the block's plan; rules 1 and 2 (fitness rise, form) guard
    // how fast load really climbs.
    const refMinutes = ref ? (refKnown ? Math.max(weekMinutes(ref.start), ref.targetHours * 60) : ref.targetHours * 60) : sk.targetHours * 60;
    const mins = weekMinutes(ws);
    // Hours that build from recent riding (ridertype.ts) are a target, not a ceiling: the rider can
    // still add time up to what they have, and rule 1 guards how fast fitness really climbs.
    const loadRef = ref?.fullHours ? Math.max(refMinutes, ref.fullHours * 60) : refMinutes;
    if (LOADING.includes(sk.type) && ref && mins > loadRef * 1.1 + 1) fail(6, `Week is ${(mins / 60).toFixed(1)} h, over 10% above the reference week (${(loadRef / 60).toFixed(1)} h)`, ws);
    // A recovery week the rider keeps at full hours (easyVolume) takes the load out instead:
    // nothing above tempo beyond its one light key session, and little middle-zone time.
    if (sk.type === "recovery" && sk.easyVolume) {
      const hard = load.minutes > 0 ? (100 * (load.zones.mid + load.zones.high)) / load.minutes : 0;
      if (ws >= ctx.today && hard > 10) fail(9, `Easy recovery week has ${hard.toFixed(0)}% of its time at tempo or harder (max 10%)`, ws);
    } else if (sk.type === "recovery" && mins > refMinutes * (sk.fullHours ? 0.8 : 0.7) + 1) fail(9, `Recovery week at ${Math.round((100 * mins) / refMinutes)}% of reference volume (max ${sk.fullHours ? 80 : 70}%)`, ws);
    if (sk.type === "taper" && mins > refMinutes * 0.6 + 1) fail(10, `Taper week at ${Math.round((100 * mins) / refMinutes)}% of reference volume (max 60%)`, ws);

    // Rule 11: long ride when the week is 12 h or more. Only real riding counts: estimated days
    // (rides Intervals.icu never saw) can't have held a long ride, so they can't demand one.
    const knownMins = weekDays.reduce((t, d) => t + (estimated(d) ? 0 : minutesOn(d)), 0);
    if (LOADING.includes(sk.type) && fullyKnown && knownMins >= 12 * 60) {
      const longest = Math.max(...weekDays.map((d) => days.get(d)?.load.minutes ?? hist.get(d)?.minutes ?? 0));
      if (longest < 180) fail(11, "12 h+ week without a ride of 3 h or more", ws);
    }

    // Rule 1: CTL rise per loading week (against the reference week's end).
    if (LOADING.includes(sk.type) && ref) {
      const endCtl = ctlByDate.get(addDays(ws, 6));
      const refEnd = addDays(ref.start, 6);
      const refCtl = ctlByDate.get(refEnd) ?? (refEnd < ctx.today ? ctx.ctl : undefined);
      if (endCtl !== undefined && refCtl !== undefined) {
        const loadingBetween = ctx.skeleton.filter((w) => w.start > ref.start && w.start <= ws && LOADING.includes(w.type)).length || 1;
        const rise = endCtl - refCtl;
        if (rise > 8 * loadingBetween) fail(1, `CTL rise ${rise.toFixed(1)} exceeds ceiling`, ws);
        else if (rise > (ctx.maxRise ?? 5) * loadingBetween) warn(1, `CTL rise ${rise.toFixed(1)} above the usual ${ctx.maxRise ?? 5} a week`, ws);
        const prevEnd = ctlByDate.get(addDays(ws, -1)) ?? ctx.ctl;
        const weekRise = endCtl - prevEnd;
        consecutiveAbove6 = weekRise > 6 ? consecutiveAbove6 + 1 : 0;
        if (consecutiveAbove6 > 2) fail(1, "CTL rose more than 6 for 3 weeks running", ws);
      }
    }
  }

  return { ok: !findings.some((f) => f.severity === "fail"), findings };
}
