// AI planner (spec 4.5 step 2). Claude designs the rolling 14 days from the session library;
// the validator decides. Failures go back to Claude (2 retries), then the default week is used.
// Numbers in reasons must come from placeholders the app fills, or from the chosen session.

import {
  type Fitness,
  legLoadOf,
  addDays,
  GOAL_PROFILES,
  keysFor,
  EMPHASIS_NAMES,
  EMPHASIS_WHY,
  taperWindows,
  softenForReadiness,
  blockOf,
  daysBetween,
  LIBRARY,
  extendKeyDays,
  strengthenWeeks,
  fitRamp,
  PURPOSE,
  LIBRARY_BY_ID,
  type Levels,
  paramsForLevel,
  planHorizon,
  systemOf,
  targetLevel,
  type GoalType,
  type PlannedSessionInput,
  range,
  type SkeletonWeek,
  validate,
  type ValidationContext,
  type ValidationResult,
  weekStart,
} from "@coach/core";

// ---------- LLM boundary (implemented by AnthropicPlannerLlm; faked in tests) ----------

export interface LlmTurn {
  role: "user" | "assistant";
  /** Assistant content is passed back exactly as received (keeps thinking blocks valid). */
  content: string | unknown[];
}

export interface LlmReply {
  content: unknown[];
  text: string;
  stopReason: string;
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}

export interface PlannerLlm {
  send(system: string, turns: LlmTurn[], opts: { effort: "low" | "medium" | "high"; schema: object }): Promise<LlmReply>;
}

// ---------- Prompt ----------

const placeholderNames = ["ftp", "ctl", "atl", "form", "week_no", "weeks_total", "target_hours", "days_to_event"] as const;
type Placeholder = (typeof placeholderNames)[number];

function catalogue(): string {
  return LIBRARY.map((e) => {
    const params = Object.entries(e.params)
      .map(([k, p]) => `${k} ${p.min}-${p.max} (default ${p.default}${p.unit ? ` ${p.unit}` : ""})`)
      .join("; ");
    return `- ${e.id}: ${e.name}. ${e.energySystem}${e.isKey ? ", KEY" : ""}. Evidence ${e.evidenceGrade} (${e.source}). Terrain ${e.terrain}. Params: ${params || "none"}.`;
  }).join("\n");
}

/** Stable system prompt: cached across calls (no dates or rider numbers in here). */
export const SYSTEM_PROMPT = `You are the planning engine of a personal cycling coach for one amateur road and time-trial rider who trains outdoors on a Wahoo Bolt.
You design the rider's next 14 days by choosing sessions from the library below and setting their parameters inside the listed ranges. You never invent sessions.

The aim is the rider's best long-term improvement: progressive overload, enough quality to drive adaptation, enough easy riding and recovery to absorb it, and consistency week after week. A plan that is too easy wastes the rider's time as surely as one that is too hard; use the time the rider has.

How to plan (from the evidence review the app is built on):
- Mostly easy riding (75-85% of time below the first threshold): pyramidal in base, moving towards polarised before racing (Rosenblat 2025; Filipas 2022). Base weeks include a controlled middle of about 5-10% of the week at tempo, as a tempo ride or a tempo finish to the long ride; build and specialty weeks keep the middle small. Time between 76% and 95% of FTP stays at or under 25% of the week.
- Key sessions: each week's keyDefault in block_weeks. Two is the evidence default (Seiler 2013; Sylta 2016). goal_profile gives this goal's Key A and Key B for each phase (the sessions that make this goal different: race pace for TT goals, sprints for crits, W′ work for short climbs, durability climbs for long climbs); use them, or a session of the same energy system and purpose. Key A goes in the shorter midweek slot and must fit it (a 75-minute slot holds 30/15s, 4 × 8 or 5 × 4, not 2 × 30); Key B goes in the longest weekend slot, done fresh, with endurance after it. Three only where keyDefault says so, a short overload in build (Rønnestad 2014/2020), and only when readiness is green; the third is a low-cost session (sprints or tempo), never an extra VO2 day. 1 in recovery weeks. Never on back-to-back days. A race or a group ride marked key counts as a key session; keep the day before it easy.
- Non-bike training (other_training: gym, runs, swims, hikes) is planned around by leg_load, and the rider's routine changes through the season (heavy-legs strength in winter, maintenance later, none near races), so read the dates given rather than assuming a weekday. heavy: that day is an easy ride, the day after easy endurance (never a key session, never VO2 or sprints), sprints no sooner than 48 hours after; when there is a heavy day, Key A goes about 36-48 hours after it and Key B at the weekend. moderate (maintenance strength, an easy run): a morning session makes that day's ride easy, no sprints the next day; an evening session after a key ride is fine (hard days hard). light: no limit. Entries with done true already happened (synced from Intervals.icu, with rpe when given): an unplanned heavy session yesterday makes today easy. Without heavy training, spread the keys with two or more days between them.
- fitness (when present) is the app's model from the last 6 weeks: ftp_estimate, critical power and W′, and durability (best late effort in a long ride as % of the fresh best). It never changes targets (those are % of FTP); use it to choose emphasis: durability under 90% favours long rides with efforts late in the ride (long-ride-tempo-finish, long-ride-late-sprints); direction "stale" means no near-maximal effort in 6 weeks, so a key session with a full-gas finish or an FTP test is worth placing on a fresh day.
- Readiness: readiness.state is green, amber or red, from HRV against its 4-week band, the rider's wellness answers and how the last key sessions went (reasons lists why). Amber: the app turns a key session today or tomorrow into steady endurance of the same length, so plan the week's keys on later days where you can. Red: the app has already brought the recovery week forward (block_outlook shows it, unload triggered), which cuts the hours; plan it easy and short. Never treat a high HRV as a reason to add load.
- The whole block, not just this fortnight (as TrainerRoad's Plan Builder lays out a plan): block_outlook lists every remaining week of the block with its phase, target hours, key sessions and long-ride length. Plan these 14 days as the next steps of that arc. Each week's riding (what this_week_so_far shows already ridden, plus what you plan) lands within about half an hour of its target_hours where the rider's time allows; add time to endurance rides rather than intensity to get there.
- Use the rider's time. The rider is experienced and wants every available minute used: target_hours is fitted to their availability (recommended_hours is what the block alone would suggest). Plan a ride on every day with time, each filling that day's available minutes. One day a week is the easy day: recovery riding only (recovery spin), filling its slot. Key sessions are the core of the plan; fill a key day's spare time with easy endurance after the main set (extend_min) rather than harder intervals.
- Long ride: about the week's long_ride_min, which grows by 15 minutes each loading week (Dynamic Endurance) towards the goal's need, never past the rider's longest slot, and is shorter in recovery weeks. When a week is marked back_to_back the goal wants a longer ride than any slot: treat Saturday and Sunday as a pair of long rides, with any late efforts on Saturday.
- At least one rest day, or a day of recovery riding only, every calendar week.
- Weekly hours follow target_hours for that week. Every session must fit the minutes available that day.
- Long ride of 3 to 5 hours when the week is 12 hours or more.
- Non-bike training: heavy leg load means no key session that day or the day after, no sprints within 48 hours after, no VO2 within 24 hours; moderate leg load in the morning means an easy ride that day and no sprints the next.
- Races through the season (events): an A race is the block's target and tapers through taper and race weeks, counted in days back from the race (goal_profile.taper.length_days); where block_outlook gives taper_from, the taper starts part-way through that loading week. taper_windows lists every taper day range: kind A (the taper's first days: ride at most share of each day's time, short taper sessions only) and kind B (a mini-taper before a B race, or another A race: nothing hard, openers the day before, at most share of the time). A C race changes nothing around it but is itself the day's key session, so it counts against the week's key sessions.
- indoor_days are days the rider rides the trainer (weather or time). Intervals, endurance and recovery are fine there; long-ride formats and rolling endurance are road rides and are refused. Keep indoor sessions to the day's time; an hour and a half is a full indoor ride.
- A block that rolls on after the rider's block has an emphasis (block_outlook emphasis: extensive threshold, VO2 or intensive threshold) so a long season doesn't repeat the same block; goal_profile.keys already shows that block's Key A and Key B by phase.
- Recovery weeks marked easy_volume (a planned unload while readiness is green) keep the rider's hours but take the load out: all endurance and recovery riding plus one light key session, with 10% or less of the week at tempo or harder. A triggered unload (readiness red) and other recovery weeks are 60-70% of the previous loading week, leaving slots partly empty. Taper weeks follow goal_profile.taper: volume cut, intensity kept with short race-pace and VO2 touches.
- Intensity distribution: each week's split in block_outlook (low / middle / high % of time) is the goal's target for that phase; extra hours become easy riding and a longer long ride, never extra hard sessions.
- Key sessions must have moderate or strong evidence. Weak and practice-only key sessions (sweet spot, over-unders, ladders, cruise or hard-start threshold, pyramids, simulations) are only for race-specific work goal_profile names; the app swaps any others for an evidenced session of the same energy system.
- Progress key sessions across weeks (more reps or slightly higher targets) rather than jumping.
- Variety keeps the rider interested, but never at the cost of the plan. Don't repeat the same key session within 10 days (recent_sessions lists the last fortnight); rotate between sessions that train the same energy system at a similar dose (for example threshold 4 × 8, 5 × 6, 3 × 12, 2 × 15, threshold hill repeats; or 30/15s, 40/20s, 30/30s, varied-power VO2, 6 × 3). Rotate endurance formats too (plain, rolling, cadence drills, progressive, sprint touches), and the long rides especially: rolling, with sprints, with late sprints when tired, progressive, with fast spin, with tempo blocks or a tempo finish; never the same format on both weekend days or two weeks running. Keep the week's purpose and dose the same; change the format, not the training goal. Use hill formats only when the session's terrain suits the rider's roads.
- Dose of key sessions: the rider has a progression level (1-10) per energy system (progression_levels). After you answer, the app sets the reps, durations and targets of each key session to match the rider's level for that week, so choose the session and the day; any key-session params you give are a starting point. Because of that, don't quote rep counts or durations of key sessions in their reasons.
- If a situation is given, it says why these dates are being re-planned. After a rider's swap: put a dropped key session back on a date where spacing allows (required_sessions lists it); if the swap added a key session, ease the next key session so the week keeps its key count; keep the calendar week's load close to the plan. Change only what the situation needs and leave other days as they were where possible. The summary then says what moved and why.

Session library (id: name, energy system, KEY if it counts as a key session, evidence, terrain, parameters):
${catalogue()}

Output rules:
- "days" has one entry per date in dates_to_plan, keyed by the date, rest days included. Use session "rest" for a rest day (empty params).
- One session per date. Use slot "commute" only on dates marked commute_available.
- Do not change dates listed in fixed_days; repeat them exactly as given.
- Each reason is one or two plain sentences on why this session is on this day, in British English, blunt and specific.
- Numbers in reasons and the summary: write {ftp}, {ctl}, {atl}, {form}, {week_no}, {weeks_total}, {target_hours} or {days_to_event} and the app fills them in ({ftp} includes "W"; {target_hours} is a bare number, so write "{target_hours} hours"). You may also use numbers that appear in the chosen session's name or its params. Never write any other number.
- summary: one sentence on the shape of the fortnight.`;

/** Output schema. With `dates`, `days` is an object with one required entry per date, so the
 * answer can't skip a date (array length can't be constrained in structured outputs; before
 * this, about 1 run in 5 returned a single day and needed a retry). The day shape is a $ref:
 * repeating it per date made the grammar too large for the API. A new date set costs a one-time
 * schema compile, then is cached for 24 hours. */
const daySchema = (withDate: boolean) => ({
  type: "object",
  properties: {
    ...(withDate ? { date: { type: "string", format: "date" } } : {}),
    slot: { type: "string", enum: ["morning", "evening", "commute"] },
    session: { type: "string", enum: [...LIBRARY.map((e) => e.id), "rest"] },
    params: {
      type: "array",
      items: { type: "object", properties: { name: { type: "string" }, value: { type: "number" } }, required: ["name", "value"], additionalProperties: false },
    },
    reason: { type: "string" },
  },
  required: [...(withDate ? ["date"] : []), "slot", "session", "params", "reason"],
  additionalProperties: false,
});
export const schemaFor = (dates?: string[]) =>
  dates
    ? {
        // The day shape is defined once and referenced per date, to keep the grammar small.
        $defs: { day: daySchema(false) },
        type: "object",
        properties: {
          days: { type: "object", properties: Object.fromEntries(dates.map((d) => [d, { $ref: "#/$defs/day" }])), required: dates, additionalProperties: false },
          summary: { type: "string" },
        },
        required: ["days", "summary"],
        additionalProperties: false,
      }
    : { type: "object", properties: { days: { type: "array", items: daySchema(true) }, summary: { type: "string" } }, required: ["days", "summary"], additionalProperties: false };

interface ModelDay {
  date: string;
  slot: "morning" | "evening" | "commute";
  session: string;
  params: { name: string; value: number }[];
  reason: string;
}

// ---------- Context sent each call ----------

export interface PlanRequest {
  today: string;
  goal: GoalType;
  skeleton: SkeletonWeek[];
  ctx: ValidationContext;
  ftp: number;
  /** The fitness model's latest estimate (fitness.ts). */
  fitness?: Fitness | null;
  /** Already-planned sessions to keep unchanged (e.g. days 1-13 on the nightly run). */
  fixed: (PlannedSessionInput & { reason: string })[];
  /** Dates to design. Defaults to every day of the horizon not in `fixed`. */
  open?: string[];
  commuteDays?: string[];
  recentDebriefs?: { date: string; session: string; executionScore?: number; rpe?: number }[];
  memory?: string[];
  required?: { libraryId: string; reason: string }[];
  /** Rider's progression levels: the app sets key-session doses from them. */
  levels?: Levels;
  /** Sessions from the last 14 days (planned or done), so the planner can vary formats. */
  recent?: { date: string; session: string }[];
  /** Why these dates are being re-planned (e.g. the rider swapped a session); guides the rebalance. */
  situation?: string;
  horizonDays?: number;
}

function facts(r: PlanRequest): Record<Placeholder, string> {
  const wk = r.skeleton.find((w) => w.start === weekStart(r.today));
  const nextRace = r.ctx.events.filter((e) => e.kind === "race" && e.date >= r.today).sort((a, b) => a.date.localeCompare(b.date))[0];
  return {
    ftp: `${r.ftp} W`,
    ctl: r.ctx.ctl.toFixed(0),
    atl: r.ctx.atl.toFixed(0),
    form: (r.ctx.ctl - r.ctx.atl).toFixed(0),
    week_no: String(wk?.weekNo ?? 1),
    weeks_total: String(blockOf(r.skeleton, r.today).length),
    target_hours: String(wk?.targetHours ?? 0), // a bare number: reasons write "{target_hours} hours"
    days_to_event: nextRace ? String(daysBetween(r.today, nextRace.date)) : "no race booked",
  };
}

function userMessage(r: PlanRequest, open: string[]): string {
  const n = r.horizonDays ?? 14;
  const dates = range(r.today, n);
  const weeks = [...new Set(dates.map(weekStart))].map((ws) => r.skeleton.find((w) => w.start === ws)).filter(Boolean);
  const hist = r.ctx.history.slice(-28);
  return JSON.stringify(
    {
      today: r.today,
      goal: r.goal,
      goal_profile: (() => {
        const p = GOAL_PROFILES[r.goal];
        const emphasis = weeks[0]?.emphasis;
        const keys = Object.fromEntries((["base", "build", "specialty"] as const).map((ph) => [ph, keysFor(r.goal, ph, emphasis).map((k) => ({ role: k.role, session: k.id }))]));
        return { method: p.method, ...(emphasis ? { block_emphasis: EMPHASIS_NAMES[emphasis], emphasis_why: EMPHASIS_WHY[emphasis] } : {}), keys, taper: { length_days: p.taper.length, weeks_as_share_of_hours: p.taper.weeks, race_week_share: p.taper.race, sessions: p.taperKeys.map((k) => k.id) } };
      })(),
      ...(r.ctx.readiness ? { readiness: { state: r.ctx.readiness.state, reasons: r.ctx.readiness.reasons } } : {}),
      ...(r.fitness ? { fitness: { ftp_estimate: r.fitness.ftpEstimate, cp: r.fitness.cp, w_prime_kj: r.fitness.wPrime ? Math.round(r.fitness.wPrime / 100) / 10 : null, durability_pct: r.fitness.durability?.pct ?? null, direction: r.fitness.direction } } : {}),
      ftp_watts: r.ftp,
      fitness: { ctl: Math.round(r.ctx.ctl), atl: Math.round(r.ctx.atl), form: Math.round(r.ctx.ctl - r.ctx.atl) },
      dates_to_plan: open,
      fixed_days: r.fixed.filter((s) => !open.includes(s.date)).map((s) => ({ date: s.date, slot: s.slot, session: s.libraryId, params: s.params })),
      availability_minutes: Object.fromEntries(dates.map((d) => [d, r.ctx.availability[d] ?? 0])),
      commute_available: r.commuteDays ?? [],
      other_training: r.ctx.gymDays.filter((g) => g.date >= addDays(r.today, -3) && g.date <= dates.at(-1)!).map((g) => ({ date: g.date, kind: g.kind ?? "strength", leg_load: legLoadOf(g), time: g.time, ...(g.minutes ? { minutes: g.minutes } : {}), ...(g.label ? { label: g.label } : {}), ...(g.done ? { done: true } : {}), ...(g.rpe ? { rpe: g.rpe } : {}) })),
      events: r.ctx.events.filter((e) => e.date >= r.today && e.date <= dates.at(-1)!),
      taper_windows: taperWindows(r.skeleton, r.ctx.events).filter((w) => w.to >= r.today && w.from <= dates.at(-1)!).map((w) => ({ from: w.from, to: w.to, ...(w.event ? { race: w.event } : {}), ...(w.name ? { name: w.name } : {}), kind: w.kind, share: w.share, hard_sessions: w.keys === "taper" ? "taper sessions only" : "none; openers the day before" })),
      indoor_days: (r.ctx.indoorDays ?? []).filter((d) => d >= r.today && d <= dates.at(-1)!),
      block_weeks: weeks,
      block_outlook: r.skeleton.filter((w) => w.start >= weekStart(r.today) && (w.blockNo ?? 1) === (weeks[0]?.blockNo ?? 1)).map((w) => ({ week: w.weekNo, start: w.start, phase: w.type, target_hours: w.targetHours, recommended_hours: w.recommendedHours ?? w.targetHours, ...(w.easyVolume ? { easy_volume: true } : {}), ...(w.unload ? { unload: w.unload } : {}), ...(w.backToBack ? { back_to_back: true } : {}), ...(w.taperFrom ? { taper_from: w.taperFrom } : {}), ...(w.emphasis ? { emphasis: EMPHASIS_NAMES[w.emphasis] } : {}), ...(w.split ? { split: w.split } : {}), key_sessions: w.keyDefault, long_ride_min: w.longRideMin })),
      this_week_so_far: { minutes_ridden: Math.round(r.ctx.history.filter((h) => h.date >= weekStart(r.today) && h.date < r.today).reduce((t, h) => t + h.minutes, 0)), target_hours: weeks[0]?.targetHours },
      health: r.ctx.healthFlags.filter((f) => !f.clearedAt).map((f) => f.kind),
      last_28_days: hist.map((h) => ({ date: h.date, minutes: Math.round(h.minutes), tss: Math.round(h.tss), key: h.hadKey })),
      recent_debriefs: r.recentDebriefs ?? [],
      required_sessions: r.required ?? [],
      recent_sessions: r.recent ?? [],
      ...(r.levels ? { progression_levels: r.levels } : {}),
      ...(r.situation ? { situation: r.situation } : {}),
      rider_notes: r.memory ?? [],
    },
    null,
    1,
  );
}

// ---------- Checking the model's answer ----------

const NUM = /\d+(?:\.\d+)?/g;

export function fillReason(reason: string, f: Record<Placeholder, string>, s: { libraryId: string; params: Record<string, number> }): { text: string } | { error: string } {
  const unknown = [...reason.matchAll(/\{([a-z_]+)\}/g)].map((m) => m[1]!).filter((p) => !(placeholderNames as readonly string[]).includes(p));
  if (unknown.length) return { error: `unknown placeholder {${unknown[0]}}` };
  const withoutPlaceholders = reason.replace(/\{[a-z_]+\}/g, "");
  const allowed = new Set<string>([...(LIBRARY_BY_ID[s.libraryId]?.name.match(NUM) ?? []), ...Object.values(s.params).map(String)]);
  const stray = (withoutPlaceholders.match(NUM) ?? []).filter((n) => !allowed.has(n));
  if (stray.length) return { error: `number "${stray[0]}" in a reason is not from the data; use a placeholder` };
  return { text: reason.replace(/\{([a-z_]+)\}/g, (_m, p: Placeholder) => f[p]) };
}

export type PlannerOutcome =
  | { source: "claude"; plan: (PlannedSessionInput & { reason: string })[]; summary: string; validation: ValidationResult; attempts: number }
  | { source: "default"; plan: (PlannedSessionInput & { reason: string })[]; summary: string; validation: ValidationResult; attempts: number; why: string };

export interface UsageSink {
  (u: { route: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number }): Promise<void> | void;
}

/** Key sessions get their dose from the rider's level for that week (Claude picks the session). */
function doseFor(r: PlanRequest, date: string, id: string, params: Record<string, number>): Record<string, number> {
  const e = LIBRARY_BY_ID[id];
  const sys = e ? systemOf(e.energySystem) : null;
  if (!r.levels || !e?.isKey || !sys) return params;
  const wk = r.skeleton.find((w) => w.start === weekStart(date));
  const p = paramsForLevel(id, targetLevel(r.levels[sys], wk?.type ?? "base"), r.ctx.availability[date] ?? Infinity);
  return p ?? params;
}

export async function planWithClaude(llm: PlannerLlm | null, r: PlanRequest, opts: { effort?: "low" | "medium" | "high"; logUsage?: UsageSink; maxRetries?: number; onRetry?: (attempt: number, problems: string[]) => Promise<void> | void } = {}): Promise<PlannerOutcome> {
  const n = r.horizonDays ?? 14;
  const dates = range(r.today, n);
  const open = r.open ?? dates.filter((d) => !r.fixed.some((s) => s.date === d));
  const f = facts(r);
  // Fallback keeps the days that are already fixed (e.g. on the Bolt) and only fills the open
  // dates from the standard week; if that combination breaks a rule, use the standard week whole.
  const fallback = (why: string, attempts: number): PlannerOutcome => {
    // Fixed days (the rider's choices, days already on the Bolt) are pinned, and the standard
    // week is built around them; only if that can't pass the rules is the plain standard week used.
    const kept = r.fixed.filter((s) => !open.includes(s.date));
    const around = planHorizon({ today: r.today, days: n, goal: r.goal, skeleton: r.skeleton, ctx: r.ctx, pinned: kept, ...(r.levels ? { levels: r.levels } : {}) });
    const keptKeys = new Set(kept.map((s) => `${s.date}|${s.libraryId}`));
    const tag = (s: PlannedSessionInput) => ({ ...s, reason: kept.find((k) => keptKeys.has(`${s.date}|${s.libraryId}`) && k.date === s.date)?.reason ?? "Standard week from your plan." });
    // Days already set are never thrown away: if no valid plan can be built around them, return
    // the plan around them anyway; the commit then refuses it and the existing plan stays.
    if (kept.length) return { source: "default", plan: around.days.flatMap((x) => x.sessions).map(tag), summary: "Standard sessions around the days you've set, while the coach is unavailable.", validation: around.result, attempts, why };
    const d = planHorizon({ today: r.today, days: n, goal: r.goal, skeleton: r.skeleton, ctx: r.ctx, ...(r.levels ? { levels: r.levels } : {}) });
    const standard = d.days.flatMap((x) => x.sessions).map((s) => ({ ...s, reason: "Standard week from your plan." }));
    return { source: "default", plan: standard, summary: "Standard week while the coach is unavailable.", validation: d.result, attempts, why };
  };
  if (!llm) return fallback("no AI planner configured", 0);

  const turns: LlmTurn[] = [{ role: "user", content: userMessage(r, open) }];
  const maxRetries = opts.maxRetries ?? 2;
  let lastProblem = "";
  for (let attempt = 1; attempt <= maxRetries + 1; attempt++) {
    let reply: LlmReply;
    try {
      reply = await llm.send(SYSTEM_PROMPT, turns, { effort: opts.effort ?? "high", schema: schemaFor(open) });
    } catch (e) {
      return fallback(`Claude call failed: ${e instanceof Error ? e.message : String(e)}`, attempt);
    }
    await opts.logUsage?.({ route: "plan-horizon", model: reply.model, ...reply.usage });
    if (reply.stopReason === "refusal") return fallback("Claude declined the request", attempt);
    if (reply.stopReason === "max_tokens") return fallback("Claude's answer was cut off", attempt);

    const problems: string[] = [];
    let parsed: { days: ModelDay[]; summary: string } | null = null;
    try {
      const raw = JSON.parse(reply.text) as { days: ModelDay[] | Record<string, Omit<ModelDay, "date">>; summary: string };
      // Keyed by date (the schema) or, from older replies and tests, a list.
      const days = Array.isArray(raw.days) ? raw.days : Object.entries(raw.days ?? {}).map(([date, d]) => ({ ...d, date }));
      parsed = { days, summary: raw.summary };
    } catch {
      problems.push("The answer was not valid JSON.");
    }

    const plan: (PlannedSessionInput & { reason: string })[] = r.fixed.filter((s) => !open.includes(s.date)).map((s) => ({ ...s }));
    if (parsed) {
      const got = new Set(parsed.days.map((d) => d.date));
      const missing = open.filter((d) => !got.has(d));
      if (missing.length) problems.push(`You returned ${parsed.days.length} days (${parsed.days.map((d) => d.date).join(", ") || "none"}) but dates_to_plan has ${open.length}. Missing: ${missing.join(", ")}. Return all ${open.length}, rest days included.`);
      for (const d of parsed.days) {
        if (!open.includes(d.date)) continue; // fixed or out-of-range dates are ignored
        if (d.session === "rest") continue;
        const params = Object.fromEntries(d.params.map((p) => [p.name, p.value]));
        const filled = fillReason(d.reason, f, { libraryId: d.session, params });
        // A stray number in a reason ("zone 2") isn't worth another round trip: use the
        // session's standard purpose instead.
        const reason = "error" in filled ? (PURPOSE[d.session]?.why ?? LIBRARY_BY_ID[d.session]?.name ?? "From your plan.") : filled.text;
        if (d.slot === "commute" && !(r.commuteDays ?? []).includes(d.date)) problems.push(`${d.date}: commute slot used on a day without a commute.`);
        plan.push({ date: d.date, slot: d.slot, libraryId: d.session, params: doseFor(r, d.date, d.session, params), reason });
      }
      const dupes = plan.map((p) => p.date).filter((d, i, xs) => xs.indexOf(d) !== i);
      if (dupes.length) problems.push(`More than one session on ${dupes[0]}.`);
    }

    // Spare time on new key days becomes easy endurance after the intervals (days already fixed
    // are left as they are).
    // A week over the 10% ramp is trimmed here rather than sent back (the planner can't count
    // hours reliably); then spare time on key days becomes easy endurance up to the cap.
    // Then each loading week gets its quality sessions and some tempo (checked changes only).
    if (parsed && problems.length === 0) {
      const ramped = fitRamp(plan, r.ctx, open);
      // (Not on a rebalance after a swap: that changes only what the swap needs.)
      const strong = r.situation || r.ctx.healthFlags.some((x) => !x.clearedAt) ? ramped : (strengthenWeeks(ramped, r.ctx, { goal: r.goal, only: open, ...(r.levels ? { levels: r.levels } : {}) }) as typeof plan);
      // Readiness amber: a key session today or tomorrow becomes steady riding of the same length.
      plan.splice(0, plan.length, ...(softenForReadiness(extendKeyDays(strong, r.ctx, open, dates.at(-1)), r.ctx, open) as typeof plan));
    }
    const validation = validate(plan, r.ctx);
    for (const fnd of validation.findings) if (fnd.severity === "fail") problems.push(`Rule ${fnd.rule}${fnd.date ? ` (${fnd.date})` : ""}: ${fnd.message}`);

    if (problems.length === 0 && parsed) {
      const summary = parsed.summary.replace(/\{(\w+)\}/g, (m, k: string) => (f as Record<string, string>)[k] ?? m).trim();
      return { source: "claude", plan, summary: summary.length > 12 && !/placeholder/i.test(summary) ? summary : "Plan updated for the next fortnight.", validation, attempts: attempt };
    }
    lastProblem = problems.join(" ");
    await opts.onRetry?.(attempt, problems);
    turns.push({ role: "assistant", content: reply.content });
    turns.push({ role: "user", content: `The plan failed these checks. Fix every one and return the full plan for the same dates again.\n- ${problems.join("\n- ")}` });
  }
  return fallback(`plan failed validation after ${maxRetries + 1} attempts: ${lastProblem}`, maxRetries + 1);
}
