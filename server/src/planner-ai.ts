// AI planner (spec 4.5 step 2). Claude designs the rolling 14 days from the session library;
// the validator decides. Failures go back to Claude (2 retries), then the default week is used.
// Numbers in reasons must come from placeholders the app fills, or from the chosen session.

import {
  type Fitness,
  legLoadOf,
  addDays,
  GOAL_PROFILES,
  keysOf,
  EMPHASIS_NAMES,
  taperWindows,
  softenForReadiness,
  blockOf,
  daysBetween,
  LIBRARY,
  namedKeys,
  repairPlan,
  placeKey,
  activeFlag,
  returnRamp,
  stageMinutes,
  stageOn,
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
  type PlanSession,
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

/** Sessions the planner may choose: weakly evidenced key sessions only where a goal names them. */
const PLANNABLE = (() => {
  const named = new Set((Object.keys(GOAL_PROFILES) as GoalType[]).flatMap((g) => [...namedKeys(g)]));
  return LIBRARY.filter((e) => !e.isKey || ["strong", "moderate"].includes(e.evidenceGrade) || named.has(e.id));
})();

function catalogue(): string {
  const line = (e: (typeof LIBRARY)[number]) => {
    // The app sizes key sessions from the rider's level, so only the others need their parameters.
    const params = e.isKey ? "" : Object.entries(e.params).map(([k, p]) => `${k} ${p.min}-${p.max}`).join(", ");
    return `${e.id}${params ? ` (${params})` : ""}`;
  };
  const group = (key: boolean) => {
    const by = new Map<string, string[]>();
    for (const e of PLANNABLE.filter((x) => x.isKey === key)) by.set(e.energySystem, [...(by.get(e.energySystem) ?? []), line(e)]);
    return [...by].map(([sys, xs]) => `- ${sys}: ${xs.join("; ")}`).join("\n");
  };
  return `KEY sessions (the app sets reps, durations and targets from the rider's level):\n${group(true)}\nOther sessions:\n${group(false)}`;
}

/** Stable system prompt (no dates or rider numbers in here). Kept short on purpose: the app's own
 * rules handle dosing, volume, spacing repairs, tapers and tempo share after the answer, so this
 * says only what needs judgement. */
export const SYSTEM_PROMPT = `You plan training for one amateur road and time-trial cyclist: you choose sessions from the library below for the dates given. You never invent sessions. The aim is the best long-term improvement: progressive overload, enough quality, mostly easy riding, and consistency.

The app then sizes key sessions to the rider's level, fills spare time with easy riding, and checks every rule. So your job is judgement: which sessions, on which days, in what order, and why.

Choosing sessions:
- 75-85% of time easy: pyramidal in base, moving towards polarised before racing. Each week's split and target_hours are in weeks.
- Each week holds key_sessions key sessions (races and key group rides count). goal_profile.keys gives this goal's Key A and Key B for each phase: use them, or a session of the same energy system and purpose. Key A goes in a midweek slot it fits; Key B in the longest weekend slot. A third key is a low-cost one, never extra VO2.
- Never key sessions on back-to-back days, nor the same key session twice within 10 days (recent_sessions). Rotate formats within an energy system, and rotate endurance and long-ride formats too.
- One day a week is rest or recovery riding only. Ride every other day that has time, filling its available_min. The long ride is about long_ride_min; back_to_back weeks pair Saturday and Sunday.
- A week of 12 hours or more needs a ride of 3 hours or more.
- easy_volume weeks: endurance and recovery riding plus one light key session. Other recovery weeks: 60-70% of a normal week.
- other_training by leg_load. heavy: that day and the next are easy, no sprints for 48 hours, no VO2 for 24. moderate in the morning: easy ride that day, no sprints the next. light: no limit.
- taper_windows: kind A, short taper sessions only; kind B, nothing hard, openers the day before. Stay under share of each day's time. Keep the day before any race easy.
- indoor_days: no long-ride or rolling formats.
- fitness_model.durability_pct under 90 favours efforts late in long rides.
- Amber readiness: put key sessions later in the dates.
- required_sessions and situation, when given, come first. Change only what they need.

Library (id, with parameter ranges in minutes unless named otherwise):
${catalogue()}

Output:
- "days" has one entry for every date in dates_to_plan, rest days included (session "rest", empty params). One session a day. slot "commute" only on commute_available dates. fixed_days are already set: plan around them.
- reason: one plain sentence on why this session is on this day, in British English. Don't quote reps, durations or any number, except by writing {ftp}, {form}, {week_no}, {weeks_total}, {target_hours} or {days_to_event}, which the app fills in.
- summary: one sentence on the shape of these days.`;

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
    session: { type: "string", enum: [...PLANNABLE.map((e) => e.id), "rest"] },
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

/** Compact on purpose: no indentation, empty fields left out, history as weekly totals. */
export function userMessage(r: PlanRequest, open: string[]): string {
  const dates = range(r.today, r.horizonDays ?? 14);
  const end = dates.at(-1)!;
  const thisWeek = weekStart(r.today);
  const block = r.skeleton.find((w) => w.start === thisWeek)?.blockNo ?? 1;
  // The weeks being planned and the two after them: enough to see where the block is heading.
  const weeks = r.skeleton.filter((w) => w.start >= thisWeek && w.start <= addDays(end, 14));
  const emphasis = weeks[0]?.emphasis;
  const p = GOAL_PROFILES[r.goal];
  const phases = [...new Set(weeks.map((w) => w.type))].filter((t): t is "base" | "build" | "specialty" => t === "base" || t === "build" || t === "specialty");
  const near = (d: string) => d >= r.today && d <= end;
  const past = r.ctx.history.filter((h) => h.date >= addDays(thisWeek, -21) && h.date < r.today);
  const msg: Record<string, unknown> = {
    today: r.today,
    dates_to_plan: open,
    goal: r.goal,
    goal_profile: {
      method: p.method,
      ...(emphasis ? { block_emphasis: EMPHASIS_NAMES[emphasis] } : {}),
      keys: Object.fromEntries(phases.map((ph) => [ph, keysOf(r.goal, { type: ph, ...(emphasis ? { emphasis } : {}), ...(weeks.find((w) => w.type === ph)?.thresholdOnly ? { thresholdOnly: true } : {}) }).map((k) => `${k.role ?? "A"}: ${k.id}`)])),
      ...(weeks.some((w) => w.type === "taper" || w.type === "race" || w.taperFrom) ? { taper_sessions: p.taperKeys.map((k) => k.id) } : {}),
    },
    week_of_block: `${r.skeleton.find((w) => w.start === thisWeek)?.weekNo ?? 1} of ${blockOf(r.skeleton, r.today).length}`,
    weeks: weeks.map((w) => ({ start: w.start, phase: w.type, target_hours: w.targetHours, key_sessions: w.keyDefault, long_ride_min: w.longRideMin, ...(w.easyVolume ? { easy_volume: true } : {}), ...(w.unload === "triggered" ? { unload: "triggered by readiness" } : {}), ...(w.backToBack ? { back_to_back: true } : {}), ...(w.taperFrom ? { taper_from: w.taperFrom } : {}), ...(w.split ? { split: `${w.split.low}/${w.split.mid}/${w.split.high}` } : {}), ...((w.blockNo ?? 1) !== block ? { next_block: true } : {}) })),
    available_min: Object.fromEntries(open.map((d) => [d, r.ctx.availability[d] ?? 0])),
    fixed_days: r.fixed.filter((s) => !open.includes(s.date)).map((s) => ({ date: s.date, session: s.libraryId, ...(LIBRARY_BY_ID[s.libraryId]?.isKey ? { key: true } : {}) })),
    form: Math.round(r.ctx.ctl - r.ctx.atl),
    fitness_model: r.fitness ? { durability_pct: r.fitness.durability?.pct ?? null, direction: r.fitness.direction } : null,
    readiness: r.ctx.readiness && r.ctx.readiness.state !== "green" ? { state: r.ctx.readiness.state, reasons: r.ctx.readiness.reasons } : null,
    levels: r.levels ?? null,
    past_weeks: [...new Set(past.map((h) => weekStart(h.date)))].map((ws) => { const d = past.filter((h) => weekStart(h.date) === ws); return { start: ws, hours: Math.round(d.reduce((t, h) => t + h.minutes, 0) / 6) / 10, tss: Math.round(d.reduce((t, h) => t + h.tss, 0)), keys: d.filter((h) => h.hadKey).length }; }),
    recent_sessions: (r.recent ?? []).filter((x) => x.session !== "recovery-spin" && x.session !== "z2-endurance").map((x) => `${x.date} ${x.session}`),
    other_training: r.ctx.gymDays.filter((g) => g.date >= addDays(r.today, -2) && g.date <= end && legLoadOf(g) !== "light").map((g) => `${g.date} ${g.time} ${legLoadOf(g)}${g.done ? " done" : ""}`),
    events: r.ctx.events.filter((e) => e.date >= r.today && e.date <= addDays(end, 14)).map((e) => ({ date: e.date, kind: e.kind, priority: e.priority, name: e.name, minutes: e.expectedMinutes })),
    taper_windows: taperWindows(r.skeleton, r.ctx.events).filter((w) => w.to >= r.today && w.from <= end).map((w) => ({ from: w.from, to: w.to, kind: w.kind, share: w.share })),
    indoor_days: (r.ctx.indoorDays ?? []).filter(near),
    commute_available: r.commuteDays ?? [],
    required_sessions: r.required ?? [],
    situation: r.situation ?? null,
    rider_type: weeks.some((w) => w.thresholdOnly) ? "new to hard training: threshold sessions only, no VO2 or sprints as key sessions" : null,
    rider_notes: r.memory ?? [],
  };
  const empty = (v: unknown) => v === null || v === undefined || (Array.isArray(v) && v.length === 0);
  return JSON.stringify(Object.fromEntries(Object.entries(msg).filter(([, v]) => !empty(v))));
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

/** Plan by the app's own rules: no AI call, no cost. Days in `fixed` stay, `open` dates are designed
 * (every other day not fixed is a rest day that stays one), a missed key session goes back where it
 * fits, and anything that still breaks a rule is mended (repair.ts). */
export function planWithRules(r: PlanRequest): Extract<PlannerOutcome, { source: "rules" }> {
  const n = r.horizonDays ?? 14;
  const dates = range(r.today, n);
  const open = r.open ?? dates.filter((d) => !r.fixed.some((s) => s.date === d));
  const kept = r.fixed.filter((s) => !open.includes(s.date));
  const closedRest = dates.filter((d) => !open.includes(d) && !kept.some((s) => s.date === d));
  const ctx = closedRest.length ? { ...r.ctx, availability: { ...r.ctx.availability, ...Object.fromEntries(closedRest.map((d) => [d, 0])) } } : r.ctx;
  const base = planHorizon({ today: r.today, days: n, goal: r.goal, skeleton: r.skeleton, ctx, pinned: kept, ...(r.levels ? { levels: r.levels } : {}) });
  let plan: PlanSession[] = base.days.flatMap((d) => d.sessions).map((s) => kept.find((k) => k.date === s.date && k.libraryId === s.libraryId) ?? s);
  const flagged = activeFlag(r.ctx.healthFlags);
  if (!flagged) for (const q of r.required ?? []) {
    // Today's own session doesn't count when it's the one to repeat.
    if (plan.some((s) => s.libraryId === q.libraryId && s.date <= addDays(r.today, 6) && !(s.date === r.today && kept.some((k) => k.date === s.date)))) continue;
    plan = placeKey(plan, r.ctx, q.libraryId, { open, reason: q.reason, ...(r.levels ? { levels: r.levels } : {}) })?.plan ?? plan;
  }
  if (!validate(plan, r.ctx).ok) plan = repairPlan(plan, r.ctx, open);
  const ramp = returnRamp(r.ctx.healthFlags, r.today);
  const stage = stageOn(ramp, r.today);
  const summary = flagged
    ? "Rest until you say you're ready to train again."
    : ramp && stage !== null
      ? `Week ${stage + 1} of ${ramp.stages.length} back: ${["easy riding only", "one controlled hard session", "two hard sessions"][ramp.stages[stage]!.keys]}, up to ${Math.round(stageMinutes(ramp, stage, r.skeleton) / 30) / 2} hours.`
      : "Planned from your block, your time and your levels.";
  return { source: "rules", plan: plan.map((s) => ({ ...s, reason: s.reason || (PURPOSE[s.libraryId]?.why ?? "From your plan.") })), summary, validation: validate(plan, r.ctx), attempts: 0 };
}

export type PlannerOutcome =
  | { source: "rules"; plan: (PlannedSessionInput & { reason: string })[]; summary: string; validation: ValidationResult; attempts: number }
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
  // Without a usable answer the app's own rules plan the same dates, keeping the fixed days.
  const fallback = (why: string, attempts: number): PlannerOutcome => {
    const { plan, summary, validation } = planWithRules(r);
    return { source: "default", plan, summary, validation, attempts, why };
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
    if (reply.stopReason === "schema_enforcement_failed") return fallback("Claude's answer didn't match the format", attempt);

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
        // New riders' hard sessions are controlled threshold work, whatever Claude picked.
        const system = LIBRARY_BY_ID[d.session]?.energySystem;
        if (r.skeleton.find((w) => w.start === weekStart(d.date))?.thresholdOnly && LIBRARY_BY_ID[d.session]?.isKey && system !== "threshold") Object.assign(d, { session: "threshold-5x6", params: [], reason: PURPOSE["threshold-5x6"]?.why ?? "Controlled threshold work." });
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
    // A rule broken on a day or two is mended here (and any key session lost put back where it fits),
    // which costs nothing; only a plan that needs more than that goes back to Claude.
    if (parsed && problems.length === 0 && !validate(plan, r.ctx).ok) {
      const mended = repairPlan(plan, r.ctx, open);
      const again = strengthenWeeks(mended, r.ctx, { goal: r.goal, only: open, ...(r.levels ? { levels: r.levels } : {}) });
      const best = validate(again, r.ctx).ok ? again : mended;
      const changed = open.filter((d) => plan.find((x) => x.date === d)?.libraryId !== mended.find((x) => x.date === d)?.libraryId).length;
      if (changed <= 2 && validate(best, r.ctx).ok) plan.splice(0, plan.length, ...best.map((x) => ({ ...x, reason: x.reason || (PURPOSE[x.libraryId]?.why ?? "From your plan.") })));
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
