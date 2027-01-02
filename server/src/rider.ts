// Load the rider's plan context from the database and Intervals.icu (used by every job).
import { activeFlag, buildHours, isApproach, isRiderType, maxRise, type RiderStyle, shapeWeeks, shiftCadence, unrecordedDays, unrecordedFitness, withRampFrom, addDays, daysBetween, assessReadiness, type HealthFlag, returnRamp, shiftedStart, stepFitness, type Cadence, buildSession, clampParams, buildSkeleton, fitToAvailability, loadingRunForAge, plannedSkeleton, type Readiness, durationS, estimateTss, type GoalType, type GymDay, range, type TrainingEvent, type ValidationContext, weekStart } from "@coach/core";
import { type Fitness, expandPatterns, kindOfSport, syncedLegLoad, type TrainingPattern, type WellnessDay } from "@coach/core";
import type { MoveView } from "./advance";
import type { RiderDb } from "./rider-db";
import type { IntervalsClient } from "./intervals";

export interface Rider {
  ftp: number;
  maxHr: number;
  goal: GoalType;
  skeleton: ReturnType<typeof buildSkeleton>;
  /** Today's readiness (HRV band, wellness, key-session outcomes) and the cadence it set. */
  readiness: Readiness;
  /** The latest fitness model (fitness.ts), if the nightly job has run. */
  fitness?: Fitness | null;
  ctx: (today: string) => ValidationContext;
}

/** `returning`: load the rider as they'd be if they were cleared to train today (flag cleared, block
 * moved on by the time lost), to plan a return before anything is saved. */
export async function loadRider(db: RiderDb, intervals: IntervalsClient, today: string, opts: { returning?: boolean; move?: MoveView } = {}): Promise<Rider> {
  const [profile, avail, gym, events, blocks, acts, flags, overrides, keys, marks, outcomes, wellnessLog, lastReadiness, cross, checkins, fitnessNow, indoor, moves] = await Promise.all([
    db.from("profile").select("*").limit(1).single(),
    db.from("availability_template").select("*"),
    db.from("gym_days").select("*"),
    db.from("events").select("*").gte("date", addDays(today, -1)),
    db.from("blocks").select("*, goals(*)").eq("status", "active").order("start_date", { ascending: false }).limit(1),
    db.from("activities").select("*").gte("start_utc", `${addDays(today, -42)}T00:00:00Z`),
    db.from("health_flags").select("*"),
    db.from("availability_overrides").select("date, max_minutes").gte("date", addDays(today, -7)),
    db.from("planned_sessions").select("date").eq("is_key", true).neq("status", "swapped").gte("date", addDays(today, -42)).lt("date", today),
    db.from("ride_marks").select("date").gte("date", addDays(today, -28)).lt("date", today),
    db.from("progression_log").select("date, system, score, rpe").gte("date", addDays(today, -14)).lt("date", today),
    intervals.wellness(addDays(today, -35), today).catch(() => []),
    db.from("app_state").select("value").eq("key", "cursor:readiness").maybeSingle(),
    db.from("cross_training").select("*").gte("date", addDays(today, -14)),
    db.from("wellness_checkins").select("*").gte("date", addDays(today, -35)),
    db.from("app_state").select("value").eq("key", "cursor:fitness").maybeSingle(),
    db.from("indoor_days").select("date").gte("date", today),
    db.from("plan_moves").select("id, unrecorded_from, unrecorded_to, unrecorded_hours").is("undone_at", null).gte("unrecorded_to", addDays(today, -42)),
  ]);
  const keyDates = new Set((keys.data ?? []).map((k) => k.date as string));
  if (profile.error || !profile.data) throw new Error(`No profile: ${profile.error?.message}`);
  const block = blocks.data?.[0];
  const goal = (block?.goals?.kind ?? "ftp") as GoalType;
  // Readiness (report P1): HRV against its 4-week band, the wellness answers in Intervals.icu, and
  // how the last key sessions went. It sets the recovery cadence (green extends the run a week,
  // red brings the unload forward) and turns a key session easy on an amber day.
  const EXPECTED_RPE: Record<string, number> = { threshold: 7, vo2: 8, anaerobic: 9, sprint: 9 };
  let healthFlags: HealthFlag[] = (flags.data ?? []).map((f) => ({ kind: f.kind, startedAt: f.started_at, ...(f.cleared_at ? { clearedAt: f.cleared_at } : opts.returning ? { clearedAt: today } : {}), ...(f.ramp_from ? { rampFrom: f.ramp_from } : {}) }));
  const move = opts.move;
  if (move?.rampFrom || move?.rampBack !== undefined) healthFlags = withRampFrom(healthFlags, move.rampFrom ?? move.rampBack ?? null);
  const recovering = Boolean(activeFlag(healthFlags) || returnRamp(healthFlags, today));
  const measured = assessReadiness({
    today,
    wellness: mergeCheckins(
      (wellnessLog as Awaited<ReturnType<IntervalsClient["wellness"]>>).map((w) => ({ date: w.id, hrv: w.hrv ?? null, soreness: w.soreness ?? null, fatigue: w.fatigue ?? null, stress: w.stress ?? null, mood: w.mood ?? null, motivation: w.motivation ?? null, sleepQuality: w.sleepQuality ?? null })),
      (checkins.data ?? []) as CheckinRow[],
    ),
    keys: (outcomes.data ?? []).filter((o) => o.system in EXPECTED_RPE).map((o) => ({ date: o.date as string, score: o.score as number | null, rpe: o.rpe as number | null, expectedRpe: EXPECTED_RPE[o.system as string]! })),
  });
  // Ill or injured is never "good to go", whatever the other signals say. Easing back is left as
  // measured: the ramp already sets the load, and amber would turn its controlled sessions into easy rides.
  const readiness: Readiness = activeFlag(healthFlags) && measured.state === "green" ? { ...measured, state: "amber", reasons: ["You're recovering", ...measured.reasons] } : measured;
  // The recovery cadence only moves on evidence: with no signal at all, or while recovering, the
  // block keeps its default run rather than earning an extra loading week.
  const cadenceState = recovering || measured.signals.length === 0 ? undefined : measured.state;
  const birthYear = Number(profile.data.birth_year ?? 0);
  const loadingRun = loadingRunForAge(birthYear > 1900 ? Number(today.slice(0, 4)) - birthYear : undefined);
  // Cadence decisions already made (a run extended last week stays extended), then today's.
  const was = ((): { cadence?: Cadence; style?: string; hours?: Record<string, number> } | null => {
    try {
      return JSON.parse(String(lastReadiness.data?.value ?? "null"));
    } catch {
      return null;
    }
  })();
  let prior: Cadence | null = was?.cadence ?? null;
  if (prior && move) prior = shiftCadence(prior, move.weeks);
  const blockStart = (block?.start_date as string | undefined) ?? weekStart(today);
  const planned = plannedSkeleton({
    goal,
    start: opts.returning && block ? returnStart(block, (flags.data ?? []) as FlagRow[], today) : block && move ? addDays(blockStart, -7 * move.weeks) : blockStart,
    hours: Number(block?.hours ?? 11),
    loadingRun,
    ...(block?.goals?.target_date ? { eventDate: block.goals.target_date } : {}),
  }, addDays(today, 28), today, cadenceState, prior);
  const planSkeleton = planned.skeleton;
  const style: RiderStyle | null = isRiderType(profile.data.rider_type) ? { type: profile.data.rider_type, approach: isApproach(profile.data.approach) ? profile.data.approach : "balanced" } : null;

  const week: number[] = [75, 90, 90, 90, 60, 240, 180];
  for (const a of avail.data ?? []) week[a.weekday] = a.max_minutes;
  const span = range(addDays(planSkeleton[0]!.start, -7), planSkeleton.length * 7 + 28);
  const dow = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
  const availability: Record<string, number> = Object.fromEntries(span.map((d) => [d, week[dow(d)] ?? 0]));
  for (const o of overrides.data ?? []) availability[o.date as string] = o.max_minutes as number; // one-off day changes win
  // The plan uses the time the rider has (JOIN/TrainerRoad style): each week's hours come from
  // their availability; the block's own recommendation stays on each week for display.
  const fitted = fitToAvailability(planSkeleton, availability);
  // Non-bike training: the rider's routine for this part of the season, plus what Intervals.icu
  // synced (an unplanned gym session or run still keeps the next day's riding sensible).
  const patterns = ((gym.data ?? []) as GymRow[]).map(patternOfRow);
  const plannedOther = expandPatterns(patterns, span);
  const doneOther: GymDay[] = ((cross.data ?? []) as CrossRow[]).flatMap((c) => {
    const kind = kindOfSport(c.sport);
    if (!kind) return [];
    const planned = plannedOther.find((g) => g.date === c.date && g.kind === kind);
    const rpe = c.rpe ?? undefined;
    const legLoad = syncedLegLoad(kind, c.minutes, rpe, planned?.legLoad, c.leg_load ?? undefined);
    const hour = c.start_local ? Number(String(c.start_local).slice(11, 13)) : 18;
    return [{ date: c.date, type: kind === "strength" ? (legLoad === "light" ? "upper_body" : "heavy_legs") : "other", kind, legLoad, time: hour < 12 ? "morning" : "evening", minutes: c.minutes, done: true, ...(rpe ? { rpe } : {}) } satisfies GymDay];
  });
  // A synced session replaces the planned one of the same kind that day (it says what really happened).
  const gymDays: GymDay[] = [...plannedOther.filter((g) => !(g.date < today && doneOther.some((x) => x.date === g.date && x.kind === g.kind))), ...doneOther];
  const evs: TrainingEvent[] = (events.data ?? []).map((e) => ({ date: e.date, kind: e.kind, name: e.name, priority: e.priority, expectedMinutes: e.expected_minutes, expectedTss: e.expected_tss }));

  const byDay = new Map<string, { minutes: number; tss: number }>();
  for (const a of acts.data ?? []) {
    const d = String(a.start_utc).slice(0, 10);
    const cur = byDay.get(d) ?? { minutes: 0, tss: 0 };
    byDay.set(d, { minutes: cur.minutes + a.duration_s / 60, tss: cur.tss + Number(a.tss ?? 0) });
  }
  // A day counts as a key day if a planned key session was ridden, or the riding was hard enough
  // to be one anyway (over ~75 TSS an hour, about 0.87 IF), so keys never land back to back.
  // Riding Intervals.icu never saw (Wahoo sync gaps): the rider says roughly how many hours a
  // week, mostly easy. Fill empty days in the last 4 weeks with that average (about 45 TSS an
  // hour, endurance-dominant), and use it as a floor for fitness, so the plan isn't built for
  // someone who has stopped riding.
  const untrackedHours = Number(profile.data.untracked_hours ?? 0);
  const untrackedOn = untrackedHours > 0 && (!profile.data.untracked_until || profile.data.untracked_until >= today);
  // Estimated days are flagged so day-by-day rules (rest days, consecutive keys) ignore them, and
  // the weekly hours are spread over six days, leaving the lowest-availability day as rest.
  const estimatedDays = new Set<string>();
  // Days marked done in the app whose file hasn't arrived: count the planned session's time.
  const markedDates = (marks.data ?? []).map((m) => m.date as string).filter((d) => !byDay.has(d));
  if (markedDates.length) {
    const ps = await db.from("planned_sessions").select("date, library_id, params, status").in("date", markedDates).neq("status", "swapped");
    for (const p of ps.data ?? []) {
      try {
        const w = buildSession(p.library_id as string, clampParams(p.library_id as string, (p.params as Record<string, number>) ?? {}));
        const minutes = durationS(w) / 60;
        byDay.set(p.date as string, { minutes, tss: estimateTss(w) });
        estimatedDays.add(p.date as string);
      } catch {
        // unknown session: leave the day to the untracked estimate
      }
    }
  }
  if (untrackedOn) {
    const restDow = week.indexOf(Math.min(...week));
    const perDay = (untrackedHours * 60) / 6;
    // Only before the first ride Intervals.icu has: from then on, a day with no synced ride really
    // had none (a gym day, a rest day), so it counts as no riding rather than an estimate.
    const firstSynced = (acts.data ?? []).map((a) => String(a.start_utc).slice(0, 10)).sort()[0] ?? today;
    for (const d of range(addDays(today, -28), 28)) {
      // Not on the usual rest day, or a day the rider set to no riding (they really rested).
      if (d >= firstSynced || byDay.has(d) || dow(d) === restDow || availability[d] === 0) continue;
      byDay.set(d, { minutes: perDay, tss: (perDay / 60) * 45 });
      estimatedDays.add(d);
    }
  }
  const first = untrackedHours > 0 ? ((await db.from("activities").select("start_utc").order("start_utc").limit(1).maybeSingle()).data?.start_utc as string | undefined)?.slice(0, 10) : undefined;
  const floor = untrackedHours > 0 && (!profile.data.untracked_until || profile.data.untracked_until >= addDays(today, -28))
    ? untrackedFloor(untrackedHours, first, today, (d) => (estimatedDays.has(d) && !marks.data?.some((m) => m.date === d) ? 0 : (byDay.get(d)?.tss ?? 0)))
    : { ctl: 0, atl: 0 };
  // Riding the rider says went unrecorded when they moved ahead (advance.ts): it fills empty days and
  // adds to fitness, until a real file for the day replaces it.
  const restDay = week.indexOf(Math.min(...week));
  const unrecorded = unrecordedDays(
    [...(moves.data ?? []).filter((m) => m.id !== move?.without && Number(m.unrecorded_hours) > 0).map((m) => ({ from: m.unrecorded_from as string, to: m.unrecorded_to as string, hoursAWeek: Number(m.unrecorded_hours) })), ...(move?.unrecorded ? [move.unrecorded] : [])],
    today,
    (d) => dow(d) !== restDay && week[dow(d)]! > 0,
    (d) => byDay.has(d) || Boolean(untrackedHours > 0 && first && d < first),
  );
  for (const [d, x] of unrecorded) {
    byDay.set(d, x);
    estimatedDays.add(d);
  }
  const extra = unrecordedFitness(unrecorded, today);
  const hadKey = (d: string) => {
    const x = byDay.get(d);
    return Boolean(x && x.minutes >= 20 && (keyDates.has(d) || x.tss / (x.minutes / 60) >= 75));
  };
  const history = range(addDays(today, -42), 42).map((d) => ({ date: d, minutes: byDay.get(d)?.minutes ?? 0, tss: byDay.get(d)?.tss ?? 0, hadKey: !estimatedDays.has(d) && hadKey(d), ...(estimatedDays.has(d) ? { estimated: true } : {}) }));

  const w = (wellnessLog as Awaited<ReturnType<IntervalsClient["wellness"]>>).filter((x) => x.ctl !== undefined).at(-1);
  const ctl = Math.max(w?.ctl ?? 0, floor.ctl) + extra.ctl;
  // The rider's type sets how many hours and hard sessions each week asks for, building from what they
  // really ride (ridertype.ts). This week's figure is kept once worked out, so it doesn't drift.
  const styleKey = style ? `${style.type}/${style.approach}` : undefined;
  const settled = !move && !opts.returning && styleKey && was?.style === styleKey ? was.hours?.[weekStart(today)] : undefined;
  const hours = style ? buildHours(fitted, { style, today, history, ctl, ramp: returnRamp(healthFlags, today), ...(settled !== undefined ? { prior: settled } : {}) }) : null;
  const skeleton = shapeWeeks(fitted, style, hours);
  // The app builds its own copy of the block from these decisions, so both show the same weeks.
  if (!opts.returning && !move) void db.from("app_state").upsert({ key: "cursor:readiness", value: JSON.stringify({ at: today, ...readiness, loadingRun, ...(planned.cadence ? { cadence: planned.cadence } : {}), ...(hours ? { style: styleKey, hours } : {}) }), updated_at: new Date().toISOString() }).then(() => undefined, () => undefined);

  return {
    ftp: profile.data.ftp_w,
    maxHr: profile.data.max_hr ?? 185,
    goal,
    skeleton,
    readiness,
    fitness: parseFitness(fitnessNow.data?.value),
    ctx: (t: string) => ({
      today: t,
      skeleton,
      availability,
      gymDays,
      events: evs,
      healthFlags,
      history,
      indoorDays: (indoor.data ?? []).map((r) => String(r.date)),
      ctl,
      ...(style ? { maxRise: maxRise(style) } : {}),
      atl: Math.max(w?.atl ?? 0, floor.atl) + extra.atl,
      // Amber only changes today and tomorrow, so it applies when planning from today.
      ...(t === today ? { readiness } : {}),
    }),
  };
}

/** Starting fitness for a rider whose earlier riding never synced: their stated weekly hours, up to
 * the first ride that did. From then on it moves with what was really ridden, so a layoff lowers it
 * like any other. Six weeks after that first ride the synced history speaks for itself. */
export function untrackedFloor(hoursAWeek: number, firstRide: string | undefined, today: string, tssOn: (date: string) => number): { ctl: number; atl: number } {
  const start = (hoursAWeek * 45) / 7;
  let f = { ctl: start, atl: start };
  if (!firstRide || firstRide >= today) return f;
  if (firstRide < addDays(today, -42)) return { ctl: 0, atl: 0 };
  for (const d of range(firstRide, daysBetween(firstRide, today))) f = stepFitness(f.ctl, f.atl, tssOn(d));
  return f;
}

interface FlagRow { started_at: string; cleared_at: string | null }
/** Where the block restarts when the active flag is cleared today (returning.ts shiftedStart). */
export function returnStart(block: { start_date: string; goals?: { target_date?: string | null } | null }, rows: FlagRow[], today: string): string {
  const open = rows.filter((f) => !f.cleared_at).map((f) => f.started_at).sort()[0];
  return open ? shiftedStart(block.start_date, { startedAt: open }, today, block.goals?.target_date ?? undefined) : block.start_date;
}

interface GymRow { weekday: number | null; date: string | null; type: string; kind?: string | null; leg_load?: string | null; time: "morning" | "evening"; minutes?: number | null; label?: string | null; valid_from?: string | null; valid_until?: string | null }
interface CrossRow { date: string; start_local: string | null; sport: string; minutes: number; rpe: number | null; leg_load: "heavy" | "moderate" | "light" | null }
interface CheckinRow { date: string; sleep: number | null; soreness: number | null; fatigue: number | null; stress: number | null; motivation: number | null }

/** A gym_days row as the rider's routine (rows from before kinds existed are gym sessions). */
export function patternOfRow(g: GymRow): TrainingPattern {
  return {
    ...(g.weekday !== null && g.weekday !== undefined ? { weekday: g.weekday } : {}),
    ...(g.date ? { date: g.date } : {}),
    kind: (g.kind ?? "strength") as TrainingPattern["kind"],
    legLoad: (g.leg_load ?? (g.type === "heavy_legs" ? "heavy" : "light")) as TrainingPattern["legLoad"],
    time: g.time,
    ...(g.minutes ? { minutes: g.minutes } : {}),
    ...(g.label ? { label: g.label } : {}),
    ...(g.valid_from ? { from: g.valid_from } : {}),
    ...(g.valid_until ? { until: g.valid_until } : {}),
  };
}

/** The app's morning check-in fills the wellness answers, and wins over Intervals.icu on its day. */
export function mergeCheckins(wellness: WellnessDay[], checkins: CheckinRow[]): WellnessDay[] {
  const by = new Map(wellness.map((w) => [w.date, { ...w }]));
  for (const c of checkins) {
    const w = by.get(c.date) ?? { date: c.date };
    by.set(c.date, {
      ...w,
      ...(c.sleep ? { sleepQuality: c.sleep } : {}),
      ...(c.soreness ? { soreness: c.soreness } : {}),
      ...(c.fatigue ? { fatigue: c.fatigue } : {}),
      ...(c.stress ? { stress: c.stress } : {}),
      ...(c.motivation ? { motivation: c.motivation } : {}),
    });
  }
  return [...by.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function parseFitness(v: unknown): Fitness | null {
  try {
    return v ? (JSON.parse(String(v)) as Fitness) : null;
  } catch {
    return null;
  }
}
