// Background jobs (spec 3 and 4.2): one step per call so each fits an Edge Function's time limit.
// poll-activities -> analyse (one per ride) ; plan-horizon (nightly) -> commitPlanChange.

import { activeFlag, placeKey, softenForReadiness, type PlanSession, FTP_CHECK, FTP_CHECK_GAP, placeFtpCheck, rebalance, repairPlan, returnRamp, stageOn, weeklyReview, addDays, blockOf, durabilityOf, estimateFitness, predictDifficulty, projectBlock, readinessFor, type Fitness, kindOfSport, sameParams, analyseRide, buildSession, durationS, joinRides, LIBRARY_BY_ID, nextLevel, paramsForLevel, type RideFacts, sessionLevel, sessionTitle, type System, SYSTEM_NAMES, systemOf, targetLevel, weekStart, daysBetween, type GoalType, range, type SkeletonWeek, type ValidationContext, validate, withRide,
  type Device,
  DEVICE_WORDS,
} from "@coach/core";
import { costGbp } from "./anthropic";
import { commitPlanChange } from "./commit";
import { type AuditEvent, auditBolt, auditDelivery } from "./audit";
import { writeVerdict } from "./debrief";
import { EVENING_HOUR, londonNow } from "./time";
import type { Notifier } from "./notify";
import { planWithClaude, planWithRules, type PlannerLlm, type PlannerOutcome } from "./planner-ai";
import type { IntervalsClient } from "./intervals";
import type { IntervalsWriter } from "./intervals-write";
import type { Job, Store, StoredSession } from "./store";

export interface Deps {
  store: Store;
  intervals: IntervalsClient;
  writer: Pick<IntervalsWriter, "upsertEvents" | "deleteEvent">;
  /** Rider settings and plan context, loaded from the database by the caller. */
  rider: () => Promise<{ ftp: number; maxHr: number; goal: GoalType; skeleton: SkeletonWeek[]; ctx: (today: string) => ValidationContext; fitness?: Fitness | null }>;
  today: () => string; // Europe/London date
  now?: () => number;
  /** Claude planner; when absent the default weeks are used (spec 4.5 fallback). */
  /** The rider's bike computer (wording and the delivery check). */
  device?: Device;
  llm?: PlannerLlm | null;
  /** Haiku for debrief verdicts; when absent a rules-based verdict is written. */
  debriefLlm?: PlannerLlm | null;
  /** Phone notifications; absent in tests. Failures never fail a job. */
  notify?: Notifier;
}

/** Spec 6 spend cap: planning always runs, but at £18 month-to-date it falls back to default weeks. */
export const PLAN_SPEND_STOP_GBP = 18;

/** Reason stored on a session the rider picked themselves; the rebalance never overwrites these. */
export const RIDER_SWAP_REASON = "You swapped this in from the alternatives.";
/** Reason prefix on a day the rider reported doing something other than the plan. */
export const REPORTED_REASON = "You did this instead";
const words = (d: Pick<Deps, "device">) => DEVICE_WORDS[d.device ?? "wahoo"];
const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short" });

export type Handler = (job: Job, d: Deps) => Promise<void>;

export interface SwapRequest {
  date: string;
  /** Absent: make the day a rest day. */
  libraryId?: string;
  params?: Record<string, number>;
}

/** The rider's own change to one day (Edit day, or asked for through the coach): kept through
 * every re-plan, today included. Returns the commit result and what the rebalance needs. */
export async function riderSwap(d: Deps, body: SwapRequest) {
  const t = d.today();
  const to = addDays(t, 13);
  if (body.date < t || body.date > to) return { ok: false as const, message: "That day isn't in the current plan." };
  const rider = await d.rider();
  const current = (await d.store.sessionsBetween(t, to)).filter((x) => x.status !== "swapped");
  const kept = current.filter((x) => x.date !== body.date).map((x) => ({ date: x.date, slot: x.slot, libraryId: x.libraryId, params: x.params, reason: x.reason }));
  const slot = current.find((x) => x.date === body.date)?.slot ?? "morning";
  const ctx = rider.ctx(t);
  const plan = withRide(kept, body.libraryId ? { date: body.date, slot, libraryId: body.libraryId, params: body.params ?? {}, reason: RIDER_SWAP_REASON } : null, ctx);
  const r = await commitPlanChange(d.store, d.writer, { plan, from: t, to, ctx, reason: body.libraryId ? `Swapped ${body.date} to ${body.libraryId}` : `Made ${body.date} a rest day`, rule: "swap", approvedBy: "rider", ftp: rider.ftp });
  if (!r.ok) return { ok: false as const, message: r.reason === "invalid" ? (r.validation.findings.find((f) => f.severity === "fail")?.message ?? "That breaks a training rule.") : r.message };
  const was = current.find((x) => x.date === body.date);
  const payload: RebalancePayload = { date: body.date, from: was ? { libraryId: was.libraryId, params: was.params } : null, to: body.libraryId ? { libraryId: body.libraryId, params: body.params ?? {} } : null };
  return { ok: true as const, payload };
}

export const handlers: Record<string, Handler> = {
  /** A rider's change queued from outside the app (e.g. by the coach on the rider's word). */
  swap: async (job, d) => {
    const r = await riderSwap(d, job.payload as unknown as SwapRequest);
    if (!r.ok) throw new Error(r.message);
    await rebalanceAfterSwap(d, r.payload, { notify: true });
  },
  /** Spec 4.2: the guaranteed path. List rides since the cursor and queue an analysis for each new one. */
  async "poll-activities"(job, d) {
    const today = d.today();
    // A new rider's first run reads six weeks, so the plan starts from their real riding.
    const days = Number((job.payload as { days?: number }).days ?? 14);
    // Always a rolling 14-day window: rides can reach Intervals.icu days late (Wahoo backlog), and
    // saveActivity skips ones already seen.
    const acts = await d.intervals.activities(addDays(today, -days), today);
    for (const a of acts) {
      if (!a.type) continue; // Strava-only activities arrive as empty stubs
      if (!/Ride/.test(a.type)) {
        // Gym, runs, swims: kept so the plan knows what the legs did (other.ts), not analysed.
        if (kindOfSport(a.type)) {
          await d.store.saveCrossTraining({ intervalsId: a.id, date: a.start_date_local.slice(0, 10), startLocal: a.start_date_local.slice(0, 19), sport: a.type, minutes: Math.round((a.moving_time || a.elapsed_time || 0) / 60), load: a.icu_training_load ?? null, rpe: a.icu_rpe ?? null });
        }
        continue;
      }
      const isNew = await d.store.saveActivity({
        intervalsId: a.id,
        date: a.start_date_local.slice(0, 10),
        minutes: Math.round((a.moving_time ?? 0) / 60),
        tss: a.icu_training_load ?? null,
        isCommute: Boolean(a.commute),
        hasPower: Boolean(a.icu_weighted_avg_watts),
        startLocal: a.start_date_local.slice(0, 19),
      });
      if (isNew && a.start_date_local.slice(0, 10) < addDays(today, -14)) continue; // old history: counted, not analysed
      if (isNew) await d.store.enqueue("analyse", { activityId: a.id, date: a.start_date_local.slice(0, 10) }, { dedupeKey: `analyse:${a.id}` });
      // Marked (or unmarked) as a commute in Intervals.icu after we first saw it: re-analyse the day.
      else if (await d.store.setCommute(a.id, Boolean(a.commute))) await d.store.enqueue("analyse", { activityId: a.id, date: a.start_date_local.slice(0, 10) }, { dedupeKey: `analyse:${a.id}:commute:${Boolean(a.commute)}` });
    }
    // A new rider: fitness and the first plan follow once their rides are in, never before.
    if ((job.payload as { welcome?: boolean }).welcome) {
      const at = (d.now ?? Date.now)();
      await d.store.enqueue("fitness", {}, { dedupeKey: "welcome:fitness", runAfter: at - 2000 });
      await d.store.enqueue("plan-horizon", { full: true }, { dedupeKey: `welcome:plan:${job.id}`, runAfter: at - 1000 });
    }
    // Sync check: a ride marked done in the app with no file 24 hours later means the Wahoo
    // didn't upload. Say so once, so the plan isn't quietly built on missing rides.
    const now = (d.now ?? Date.now)();
    for (const m of await d.store.rideMarks(addDays(today, -7), today)) {
      if (m.alerted || now - Date.parse(m.markedAt) < 24 * 3600_000) continue;
      if ((await d.store.dayRides(m.date)).length > 0) continue;
      await d.store.markAlerted(m.date);
      await safeNotify(d, { title: "Ride hasn't synced", body: `Your ride on ${new Date(`${m.date}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })} hasn't reached Intervals.icu. ${words(d).sync} it, or check the Intervals.icu connection.`, url: "/#today", tag: `sync-${m.date}` });
    }
    await applyLateRpe(d);
    await remindRpe(d, today, now);
  },

  /** Analyse a ride. A day can hold several rides (a split upload, a commute plus the session):
   * the day's rides are joined and matched to the planned session together, the ride holding
   * the work is linked to the session, and the others are logged as extra rides. */
  async analyse(job, d) {
    const { activityId, date } = job.payload as { activityId: string; date: string };
    const rider = await d.rider();
    // A ride the rider reported as "something else" is never judged against the planned session.
    const reported = (await d.store.rideMarks(date, date)).some((m) => m.kind);
    // Nor is a ride while ill or injured: it counts for time and load, never as a failed session.
    const planned = reported || flaggedOn(rider.ctx(d.today()).healthFlags, date) ? undefined : (await d.store.sessionsBetween(date, date)).find((s) => s.status === "planned" || s.status === "done");
    const plan = planned ? buildSession(planned.libraryId, planned.params) : null;
    const limits = { ftp: rider.ftp, maxHr: rider.maxHr };
    const day = await d.store.dayRides(date);
    const me = day.find((r) => r.id === activityId);
    const parts = day.filter((r) => !r.isCommute);
    const streams = new Map<string, Awaited<ReturnType<IntervalsClient["streams"]>>>();
    const get = async (id: string) => {
      if (!streams.has(id)) streams.set(id, await d.intervals.streams(id));
      return streams.get(id)!;
    };
    const own = analyseRide(await get(activityId), null, limits); // this ride on its own (bests, FTP)
    let linked: { id: string; facts: RideFacts } | null = null;

    if (!plan || !me || me.isCommute || parts.length <= 1) {
      // One ride (or a commute): as before, the commute is never judged against the session.
      const facts = me?.isCommute || !plan ? own : analyseRide(await get(activityId), plan, limits, { isKey: Boolean(planned && LIBRARY_BY_ID[planned.libraryId]?.isKey) });
      await d.store.saveAnalysis(activityId, me?.isCommute ? null : (planned?.externalId ?? null), me?.isCommute ? { ...own, extraTo: planned?.externalId ?? null } : facts);
      if (planned && plan && !me?.isCommute) linked = { id: activityId, facts };
      // Keyed on the score, so a re-analysis that changes it (a report, a later commute flag, a
      // scoring change) rewrites the debrief instead of leaving the old one.
      await d.store.enqueue("debrief", { activityId, date, ...(me?.isCommute && planned ? { quiet: true } : {}) }, { dedupeKey: `debrief:${activityId}:${facts.executionScore ?? "n"}:${me?.isCommute ? "c" : planned ? "p" : "u"}` });
    } else {
      // Several rides: match the plan across all of them, in time order.
      const joined = joinRides(await Promise.all(parts.map((p) => get(p.id))));
      const dayFacts = analyseRide(joined.streams, plan, limits, { isKey: Boolean(planned && LIBRARY_BY_ID[planned.libraryId]?.isKey) });
      const lengths = await Promise.all(parts.map(async (p) => (await get(p.id)).watts.length));
      const workIn = parts.map((_, i) => dayFacts.reps.filter((r) => r.startS >= joined.offsets[i]! && r.startS < joined.offsets[i]! + lengths[i]!).reduce((t, r) => t + r.durationS, 0));
      const longest = lengths.indexOf(Math.max(...lengths));
      const primaryIdx = workIn.some((x) => x > 0) ? workIn.indexOf(Math.max(...workIn)) : longest;
      const primary = parts[primaryIdx]!.id;
      for (const [i, p] of parts.entries()) {
        const solo = analyseRide(await get(p.id), null, limits);
        if (i === primaryIdx) {
          const facts = { ...dayFacts, durationS: lengths.reduce((t, x) => t + x, 0), bests: solo.bests, combinedFrom: parts.map((x) => x.id) };
          await d.store.saveAnalysis(p.id, planned!.externalId, facts);
          linked = { id: p.id, facts };
        }
        else await d.store.saveAnalysis(p.id, null, { ...solo, extraTo: primary });
        // Re-debrief every ride of the day, since the split may have changed (quietly for extras).
        await d.store.enqueue("debrief", { activityId: p.id, date, ...(i === primaryIdx ? {} : { quiet: true }) }, { dedupeKey: `debrief:${p.id}:${parts.length}` });
      }
    }

    // Progression: the session linked to the plan moves the rider's level for its system.
    if (linked && planned) await updateLevel(d, date, planned, linked.id, linked.facts);

    // FTP (spec 4.9): a planned 20-min test proposes 95% of its best 20 min, up or down; any other
    // ride proposes an increase only if its 20-min best implies an FTP at least 2% higher.
    const best20 = own.bests[1200];
    const recent = date >= addDays(d.today(), -2); // backfilled old rides don't raise FTP cards or pushes
    if (recent && best20 && own.hasPower && !own.flags.includes("power_spike")) {
      const implied = Math.round(best20 * 0.95);
      const isTest = planned?.libraryId === "ftp-test-20";
      if ((isTest && Math.abs(implied - rider.ftp) >= 3) || (!isTest && implied >= rider.ftp * 1.02)) {
        await d.store.suggestFtp({ ftp: implied, previous: rider.ftp, source: isTest ? "test" : "effort", activityId, evidence: { best_20min_w: best20, factor: 0.95, date } });
        await safeNotify(d, { title: isTest ? "FTP test result" : "Your FTP looks higher", body: `${implied} W (was ${rider.ftp} W). Open Coach to accept or keep it.`, url: "/#today", tag: "ftp" });
      }
    }
  },

  /** One-off: durability for long rides analysed before it existed (last 6 weeks), then the model. */
  async "backfill-durability"(_job, d) {
    const today = d.today();
    const rider = await d.rider();
    for (const date of range(addDays(today, -42), 42)) {
      for (const r of await d.store.dayRides(date)) {
        if (r.minutes < 100 || r.isCommute) continue;
        const dur = durabilityOf((await d.intervals.streams(r.id)).watts, rider.ftp);
        if (dur) await d.store.setDurability(r.id, dur);
      }
    }
    await d.store.enqueue("fitness", {}, { dedupeKey: `fitness:backfill:${today}` });
  },

  /** The fitness model, once a day before the evening plan (fitness.ts): FTP up or down on the
   * evidence, CP and W′ from the power curve, durability from long rides. A changed FTP is only
   * ever proposed; the rider accepts it. */
  async fitness(_job, d) {
    const today = d.today();
    const rider = await d.rider();
    const secs = [180, 300, 480, 600, 720, 1200, 1800, 3600];
    const curves = await d.intervals.powerCurves(["42d", "90d"], secs);
    const EXPECTED: Record<string, number> = { threshold: 7, vo2: 8, race_pace: 7.5 };
    const keys = (await d.store.levelEntries(addDays(today, -28), addDays(today, -1)))
      .filter((k) => k.system in EXPECTED)
      .map((k) => ({ date: k.date, system: k.system, score: k.score ?? null, rpe: k.rpe ?? null, expectedRpe: EXPECTED[k.system]! }));
    const readiness = (JSON.parse((await d.store.getCursor("readiness")) ?? "null") as { state?: "green" | "amber" | "red" } | null)?.state;
    const f = estimateFitness({ today, ftp: rider.ftp, curve42: curves["42d"] ?? {}, curve90: curves["90d"] ?? {}, durability: await d.store.durabilitySince(addDays(today, -42)), keys, ...(readiness ? { readiness } : {}) });
    await d.store.saveFitness(f);
    await d.store.setCursor("fitness", JSON.stringify(f));
    // Rides already propose increases as they come in; the model adds decreases (and increases
    // seen only in the CP fit). The same proposal isn't repeated for two weeks.
    if ((f.direction === "down" || f.direction === "up") && f.suggest && Math.abs(f.suggest - rider.ftp) >= 3) {
      const last = JSON.parse((await d.store.getCursor("fitness-suggested")) ?? "null") as { ftp: number; at: string } | null;
      if (!(last && last.ftp === f.suggest && last.at >= addDays(today, -14))) {
        await d.store.suggestFtp({ ftp: f.suggest, previous: rider.ftp, source: "model", activityId: null, evidence: { direction: f.direction, reasons: f.evidence, sources: f.sources, ...(f.cp ? { cp_w: f.cp, w_prime_j: f.wPrime } : {}), date: today } });
        await d.store.setCursor("fitness-suggested", JSON.stringify({ ftp: f.suggest, at: today }));
        await safeNotify(d, { title: f.direction === "down" ? "Your FTP may be set too high" : "Your FTP looks higher", body: `${f.suggest} W (now ${rider.ftp} W). ${f.evidence[0]}. Open Today to accept or keep it.`, url: "/#today", tag: "ftp" });
      }
    }
    // The projection log is a side record: a failure there never stops the FTP proposal above.
    try {
      await logProjection(d, today, rider);
    } catch (e) {
      console.error("projection log failed", e);
    }
  },

  /** Debrief verdict (spec 4.8): Haiku writes it from the facts, numbers filled by the app. */
  async debrief(job, d) {
    const { activityId, date, quiet } = job.payload as { activityId: string; date?: string; quiet?: boolean };
    const a = await d.store.analysis(activityId);
    if (!a) throw new Error(`No analysis for ${activityId} yet`);
    const plannedId = a.plannedExternalId ? ((await d.store.sessionsBetween(a.plannedExternalId.slice(6, 16), a.plannedExternalId.slice(6, 16))).find((s) => s.externalId === a.plannedExternalId)?.libraryId ?? null) : null;
    const rpe = await rpeOf(d, activityId, date);
    const monthStart = `${d.today().slice(0, 7)}-01`;
    const spent = (await d.store.usageSince(monthStart)).reduce((t, u) => t + u.costGbp, 0);
    const rider = await d.rider();
    const flags = rider.ctx(d.today()).healthFlags;
    const on = date ?? d.today();
    const health = flaggedOn(flags, on) ? ("off" as const) : returningOn(flags, on) ? ("returning" as const) : null;
    // Only a planned session has something to interpret; the rest are described by rule, for free.
    const llm = spent >= PLAN_SPEND_STOP_GBP || !plannedId || health ? null : (d.debriefLlm ?? null);
    const v = await writeVerdict(llm, a.facts, plannedId, rpe, { goal: rider.goal, health }, (u) => d.store.logUsage({ route: "debrief", ...u, costGbp: costGbp(u.model, u), at: new Date((d.now ?? Date.now)()).toISOString() }));
    await d.store.saveDebrief(activityId, v, v.source === "claude" ? "claude-haiku-5-5" : "rules");
    if (!quiet && (!date || date >= addDays(d.today(), -1))) await safeNotify(d, { title: "Debrief ready", body: v.summary, url: "/#debrief", tag: `debrief-${activityId}` });
  },

  /** Re-send the committed days unchanged, e.g. after the workout notes format changes. */
  async "refresh-bolt"(_job, d) {
    const today = d.today();
    const rider = await d.rider();
    const to = addDays(today, 13);
    const plan = (await d.store.sessionsBetween(today, to)).filter((s) => s.status === "planned").map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
    const r = await commitPlanChange(d.store, d.writer, { plan, from: today, to, ctx: rider.ctx(today), reason: "Refreshed workout notes", approvedBy: "planner", ftp: rider.ftp, forceWrite: true });
    if (!r.ok) throw new Error(r.reason === "invalid" ? `Plan failed validation: ${r.validation.findings.map((f) => f.message).join("; ")}` : r.message);
  },

  /** After a rider's swap: re-plan the next six days around it (spec 4.6 adapt). Keeps the week's
   * key-session count and load, puts a dropped key session back where spacing allows, and never
   * touches days the rider chose themselves. Commits automatically and notifies what moved. */
  async rebalance(job, d) {
    // Queued when the inline rebalance ran long; that one keeps going and may have finished.
    const queuedAt = (job.payload as { queuedAt?: string }).queuedAt;
    const last = queuedAt ? await d.store.lastChangeAt("rebalance after swap") : null;
    if (queuedAt && last && Date.parse(last) >= Date.parse(queuedAt)) return; // it committed after timing out
    await rebalanceAfterSwap(d, job.payload as unknown as RebalancePayload, { notify: true });
  },

  /** Progressive overload: re-size coming key sessions to the rider's current level. Never
   * today's session, never a day the rider set themselves, and only when the dose is half a
   * level or more off (so the plan doesn't churn). */
  async redose(job, d) {
    const { systems, reason, evening } = job.payload as { systems?: System[]; reason?: string; evening?: boolean };
    const today = d.today();
    // After 20:00 tomorrow is settled: only the evening plan's own re-check may still size it.
    const settled = !evening && londonNow((d.now ?? Date.now)()).hour >= EVENING_HOUR ? addDays(today, 1) : today;
    const end = addDays(today, 13);
    const rider = await d.rider();
    const ctx = rider.ctx(today);
    const levels = await d.store.levels(d.today());
    const stored = (await d.store.sessionsBetween(today, end)).filter((s) => s.status === "planned");
    const moved: string[] = [];
    // A graded return sets its own, lower doses; the rider's level doesn't raise them.
    const ramp = returnRamp(ctx.healthFlags, today);
    const plan = stored.map((s) => {
      const base = { date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason };
      const e = LIBRARY_BY_ID[s.libraryId];
      const sys = e ? systemOf(e.energySystem) : null;
      if (!e?.isKey || !sys || s.date <= settled || stageOn(ramp, s.date) !== null || s.reason === RIDER_SWAP_REASON || (systems && !systems.includes(sys))) return base;
      const weekType = rider.skeleton.find((w) => w.start === weekStart(s.date))?.type ?? "base";
      const target = targetLevel(levels[sys], weekType);
      const now = sessionLevel(s.libraryId, s.params)?.level ?? target; // extra endurance doesn't change the level
      if (Math.abs(now - target) < 0.5) return base;
      // Keep any extra endurance on the day; size the intervals within the time left.
      const ext = s.params.extend_min ?? 0;
      const sized = paramsForLevel(s.libraryId, target, (ctx.availability[s.date] ?? Infinity) - ext);
      const p = sized ? { ...sized, ...(ext ? { extend_min: ext } : {}) } : null;
      if (!p || sameParams(p, s.params)) return base;
      const from = sessionTitle(s.libraryId, s.params);
      const to = sessionTitle(s.libraryId, p);
      const lvl = sessionLevel(s.libraryId, p)?.level;
      moved.push(from === to ? `${shortDay(s.date)}: ${to} re-sized to level ${lvl?.toFixed(1) ?? "?"}` : `${shortDay(s.date)}: ${from} to ${to}`);
      return { ...base, params: p };
    });
    if (moved.length === 0) return;
    const r = await commitPlanChange(d.store, d.writer, { plan, from: today, to: end, ctx, reason: `Sessions sized to your level${reason ? ` (${reason})` : ""}: ${moved.join("; ")}`, rule: "progression", approvedBy: "auto_rule", ftp: rider.ftp });
    if (!r.ok) return; // a dose change that breaks a rule is simply not made
    await safeNotify(d, { title: reason ? `${reason}` : "Plan sized to your level", body: moved.join("; "), url: "/#plan", tag: "redose" });
  },

  /** Nightly Bolt check: compare the committed week on Intervals.icu with the plan. On a
   * mismatch, re-send the week once and check again; alert only if it's still wrong. */
  async audit(job, d) {
    const today = d.today();
    const to = addDays(today, 6);
    const sessions = await d.store.sessionsBetween(today, to);
    const events = (await d.intervals.events(today, to)) as AuditEvent[];
    const athlete = (await d.intervals.athlete?.().catch(() => null)) ?? null;
    const issues = [...auditBolt(sessions, events, today, to), ...(athlete ? auditDelivery(athlete, events, today, to, d.device) : [])];
    const second = Boolean((job.payload as { second?: boolean }).second);
    const at = new Date((d.now ?? Date.now)()).toISOString();
    await d.store.setCursor("bolt_status", JSON.stringify({ ok: issues.length === 0, issues, checkedAt: at, days: sessions.filter((s) => s.horizonState === "committed").length }));
    if (issues.length === 0) return;
    if (!second) {
      await d.store.enqueue("refresh-bolt", {}, { dedupeKey: `refresh-bolt:audit:${today}:${(d.now ?? Date.now)()}` });
      await d.store.enqueue("audit", { second: true }, { dedupeKey: `audit2:${today}:${(d.now ?? Date.now)()}`, runAfter: (d.now ?? Date.now)() + 3 * 60_000 });
      return;
    }
    // Still wrong after a re-send: tell the rider (at most once a day for the same problem).
    const key = `${today}:${issues.join("|")}`;
    if ((await d.store.getCursor("bolt_alerted")) !== key) {
      await d.store.setCursor("bolt_alerted", key);
      await safeNotify(d, { title: `${words(d).unit} check failed`, body: `${issues.slice(0, 2).join("; ")}${issues.length > 2 ? ` (+${issues.length - 2} more)` : ""}. Check the workout before you ride.`, url: "/#today", tag: "audit" });
    }
    throw new Error(`Bolt audit: ${issues.join("; ")}`);
  },

  /** Nightly, on triggers, and when the rider changes something. The app's own rules do the routine
   * work for nothing: the new day each night, mending a week that real life bent, injury and the
   * graded return. Claude is called when there is something to design: a new plan or goal, and once
   * a week for the whole of next week. The commit validates everything. */
  async "plan-horizon"(job, d) {
    const today = d.today();
    const rider = await d.rider();
    const ctx = rider.ctx(today);
    const to = addDays(today, 13);
    const stored = (await d.store.sessionsBetween(today, to)).filter((s) => s.status === "planned");
    const payload = job.payload as { full?: boolean; design?: boolean; dry?: boolean; mend?: string };
    const ill = Boolean(activeFlag(ctx.healthFlags));
    const ramp = returnRamp(ctx.healthFlags, today);
    if (ill && stored.length === 0) return; // resting: nothing to plan until the rider is ready
    // Adapt (spec 4.6): a missed or failed key session yesterday, or very low form, re-plans the
    // whole horizon; the missed or failed session is passed to Claude as one to repeat.
    // The evening run (payload.review = today) checks today's ride for a failed attempt, and
    // yesterday for a missed one: a ride after 20:00 hasn't synced yet, so "missed" waits a day.
    // Each day is checked once for each, so a repeat is never asked for twice.
    const yesterday = addDays(today, -1);
    const evening = (job.payload as { review?: string }).review === today;
    const checks = evening ? [{ day: today, missed: false, failed: true }, { day: yesterday, missed: true, failed: false }] : [{ day: yesterday, missed: true, failed: true }];
    const required: { libraryId: string; reason: string }[] = [];
    let trigger = "";
    for (const c of checks) {
      for (const k of (await d.store.sessionsBetween(c.day, c.day)).filter((s) => s.isKey && s.status === "planned")) {
        const rides = await d.store.ridesOn(c.day);
        const scores = rides.map((r) => r.executionScore).filter((x): x is number => x !== undefined);
        const markedDone = (await d.store.rideMarks(c.day, c.day)).length > 0; // rode, file not synced yet
        const when = c.day === today ? "Today's" : "Yesterday's";
        if (ill || ramp) continue; // nothing to make up while recovering or easing back
        if (c.missed && rides.length === 0 && !markedDone) {
          required.push({ libraryId: k.libraryId, reason: "Missed yesterday. Repeat it when the spacing rules allow." });
          trigger = "missed key session";
        } else if (c.failed && scores.length && Math.max(...scores) < 60) {
          required.push({ libraryId: k.libraryId, reason: `${when} attempt scored under 60. Repeat it at the same level.` });
          trigger = "failed key session";
        }
      }
    }
    if (payload.mend) trigger = trigger || payload.mend;
    if (ill) trigger = "health flag";
    if (ctx.ctl - ctx.atl < -30) trigger = trigger || "form below -30";
    // The nightly fill only designs the newest day, so if what was really ridden has made the
    // days already planned break a rule (e.g. the week's easy day ridden hard), it can't fix
    // that: re-plan the whole horizon instead of failing.
    const storedPlan = stored.map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params }));
    if (!trigger && storedPlan.length && !validate(storedPlan, ctx).ok) trigger = "this week's rides changed its balance";
    // An automatic change mends the plan that's there; only the rider's own change, a health flag or
    // an empty plan builds a new one.
    const full = Boolean(payload.full) || stored.length === 0 || ill;
    const monthStart = `${today.slice(0, 7)}-01`;
    const spent = (await d.store.usageSince(monthStart)).reduce((t, u) => t + u.costGbp, 0);
    // Claude for a new plan, or a changed goal, block or race (at most once a day, however often the
    // settings are touched); never while ill or easing back, where the rules leave nothing to choose.
    const affordable = spent < PLAN_SPEND_STOP_GBP && !ill && !ramp && Boolean(d.llm);
    const design = affordable && (stored.length === 0 || (Boolean(payload.design) && (payload.dry || (await d.store.getCursor("claude_design")) !== today)));
    const llm = design ? d.llm! : null;
    // Pinned days (the rider's own choice, e.g. "endurance tomorrow") are kept even on a full re-plan.
    const pins = ((job.payload as { pins?: { date: string; libraryId: string; params: Record<string, number> }[] }).pins ?? []).filter((p) => p.date >= today && p.date <= to).map((p) => ({ date: p.date, slot: "morning" as const, libraryId: p.libraryId, params: p.params, reason: RIDER_SWAP_REASON }));
    // The rider's own choices (swaps, Edit day, reported rides) survive every re-plan, full ones
    // included; only an active health flag overrides them (rest comes first when ill).
    const chosen = ill ? [] : stored.filter((s) => (s.reason === RIDER_SWAP_REASON || s.reason.startsWith(REPORTED_REASON)) && !pins.some((p) => p.date === s.date) && !(((job.payload as { timeChanged?: string[] }).timeChanged ?? []).includes(s.date) && durationS(buildSession(s.libraryId, s.params)) / 60 > (ctx.availability[s.date] ?? 0) + 1)).map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
    // Today is locked on automatic re-plans (commit keeps it as it is), so the planner is told so
    // and plans the rest around it, rather than around a today that would be thrown away.
    // Days whose time the rider just changed are designed afresh (today included), never held.
    const timeChanged = new Set(((job.payload as { timeChanged?: string[] }).timeChanged ?? []).filter((x) => x >= today && x <= to));
    const todayKept = ill || timeChanged.has(today) ? [] : stored.filter((s) => s.date === today && !pins.some((p) => p.date === today) && !chosen.some((c) => c.date === today)).map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
    // A full re-plan with no adapt reason (a settings change, the rider's own re-plan) leaves the
    // next two days as they are, rest days included, so tomorrow's ride doesn't change under the
    // rider. Only days that still fit the time available and pass the rules are kept, and if the
    // plan can't be built around them it is built without them.
    const steadyDates = [addDays(today, 1), addDays(today, 2)].filter((x) => !pins.some((p) => p.date === x) && !chosen.some((c) => c.date === x) && !timeChanged.has(x));
    const holdNext = full && !trigger && !ill && stored.length > 0; // not the very first plan
    let steady = holdNext ? stored.filter((s) => steadyDates.includes(s.date) && durationS(buildSession(s.libraryId, s.params)) / 60 <= (ctx.availability[s.date] ?? 0) + 1).map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason })) : [];
    let steadyRest = holdNext ? steadyDates.filter((x) => !stored.some((s) => s.date === x)) : [];
    // (Day-level rules only: weekly shares can't be judged on two days. A weekly problem they
    // cause shows when the plan is built, and then it is built without them.)
    const dayRule = (f: { rule: number; message: string }) => [2, 7, 8, 12].includes(f.rule) || (f.rule === 6 && f.message.startsWith("Planned"));
    if (validate([...pins, ...chosen, ...todayKept, ...steady], ctx).findings.some((f) => f.severity === "fail" && dayRule(f))) [steady, steadyRest] = [[], []];
    const fixedFull = [...pins, ...chosen, ...todayKept];
    let kept = stored.map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
    if (!full && trigger) {
      const movable = range(today, 14).filter((x) => !fixedFull.some((f) => f.date === x) && (x !== today || timeChanged.has(today)));
      // Amber readiness turns a hard session today or tomorrow into steady riding.
      kept = repairPlan(softenForReadiness(kept, ctx, movable), ctx, movable).map((s) => ({ ...s, reason: s.reason ?? "" }));
      // Too far gone to mend around the rider's own days: build the fortnight again.
      if (!validate(kept, ctx).ok) kept = planWithRules({ today, goal: rider.goal, skeleton: rider.skeleton, ctx, ftp: rider.ftp, fixed: fixedFull, required, levels: await d.store.levels(today) }).plan;
      for (const q of required) kept = placeRequired(kept, ctx, q, movable, await d.store.levels(today));
    }
    const fixed = full ? [...fixedFull, ...steady] : kept;
    // The last date already designed (rest days included), so the nightly fill only plans new days.
    // (Before the cursor existed, fall back to the last stored session.)
    const planned = (await d.store.getCursor("horizon_end")) ?? stored.map((s) => s.date).sort().at(-1);
    const from = planned && planned >= today ? addDays(planned, 1) : today;
    const open = full ? (steadyRest.length ? range(today, 14).filter((x) => !fixed.some((f) => f.date === x) && !steadyRest.includes(x)) : undefined) : range(from, Math.max(0, daysBetween(from, to) + 1));
    // Once a week, early in the week, Claude designs the whole of next week as one piece.
    const nextWeek = addDays(weekStart(today), 7);
    const weekType = rider.skeleton.find((w) => w.start === nextWeek)?.type;
    const weekly = evening && !full && affordable && daysBetween(weekStart(today), today) <= 2 && weekType !== undefined && weekType !== "recovery" && (await d.store.getCursor("claude_week")) !== nextWeek;
    if (open && open.length === 0 && !trigger && !weekly) return; // horizon already full; nothing new to design
    const recent = (await d.store.sessionsBetween(addDays(today, -14), addDays(today, -1))).filter((s) => s.status !== "swapped").map((s) => ({ date: s.date, session: s.libraryId }));
    const levels = await d.store.levels(d.today());
    const dry = Boolean(payload.dry);
    const retries: string[][] = [];
    const t0 = (d.now ?? Date.now)();
    type Fixed = typeof fixed;
    const lastCheck = (await d.store.sessionsBetween(addDays(today, -FTP_CHECK_GAP), addDays(today, -1))).filter((s) => s.libraryId === FTP_CHECK && s.status !== "swapped").map((s) => s.date).sort().at(-1) ?? null;
    const plan = async (fx: Fixed, op: string[] | undefined, ai: PlannerLlm | null = llm): Promise<PlannerOutcome> => {
      const request = { today, goal: rider.goal, skeleton: rider.skeleton, ctx, ftp: rider.ftp, ...(rider.fitness ? { fitness: rider.fitness } : {}), fixed: fx, required: ai && !full ? [] : required, recent, levels, ...(op ? { open: op } : {}) };
      const outcome = ai
        ? await planWithClaude(ai, request, {
            // Medium effort and one retry: the rules check the answer and mend small faults for free.
            effort: "medium",
            maxRetries: 1,
            logUsage: (u) => d.store.logUsage({ ...u, costGbp: costGbp(u.model, u), at: new Date((d.now ?? Date.now)()).toISOString() }),
            onRetry: (_attempt, problems) => void retries.push(problems),
          })
        : planWithRules(request);
      // An FTP check when recent riding can't say what FTP is (rider-chosen days are left alone).
      const dates = (op ?? range(today, 14)).filter((x) => !fx.some((f) => f.date === x));
      outcome.plan = placeFtpCheck(outcome.plan, ctx, { stale: rider.fitness?.direction === "stale", lastCheck, open: dates }).map((s) => ({ ...s, reason: s.reason ?? "" }));
      if (ai || dry) await logPlannerRun(d, { route: dry ? "plan-horizon (dry run)" : "plan-horizon", full, outcome, retries, ms: (d.now ?? Date.now)() - t0 });
      return outcome;
    };
    let outcome = await plan(fixed, open);
    if (design && !dry) await d.store.setCursor("claude_design", today);
    let designedWeek = false;
    if (weekly) {
      // Days the rider chose stay; so does anything already committed to the Bolt.
      const firm = addDays(today, 6);
      const week = range(nextWeek, 7).filter((x) => x >= firm && x <= to && !chosen.some((c) => c.date === x));
      const ours = outcome;
      const theirs = await plan(ours.plan.filter((s) => !week.includes(s.date)), week, d.llm!);
      if (theirs.source === "claude" && theirs.validation.ok) {
        outcome = theirs;
        designedWeek = true;
      }
    }
    if (dry) {
      // A test of the planner: nothing is saved or sent to the Bolt. What it would plan, and the
      // numbers it planned from, are kept for diagnosis.
      const wk = rider.skeleton.filter((w) => w.start >= weekStart(today) && w.start <= to).map((w) => ({ start: w.start, type: w.type, target: w.targetHours, rec: w.recommendedHours }));
      await d.store.setCursor("planner_dry", JSON.stringify({ at: new Date((d.now ?? Date.now)()).toISOString(), source: outcome.source, ctl: Math.round(ctx.ctl), atl: Math.round(ctx.atl), weeks: wk, history: ctx.history.filter((h) => h.date >= weekStart(today)), open: open ?? null, fixed: fixed.map((f) => [f.date, f.libraryId]), plan: outcome.plan.map((p) => [p.date, p.libraryId, p.params]), fails: outcome.validation.findings.map((f) => `${f.rule} ${f.date ?? ""} ${f.message}`) }));
      return;
    }
    const commit = () => commitPlanChange(d.store, d.writer, {
      ftp: rider.ftp,
      plan: outcome.plan,
      from: today,
      to,
      ctx,
      reason: outcome.source === "default" ? `Planned by the app's rules: ${outcome.why}` : trigger ? `${trigger[0]!.toUpperCase()}${trigger.slice(1)}: ${ill ? "resting until you're ready to train" : "the coming days have been adjusted to fit"}.` : outcome.summary,
      ...(trigger ? { rule: trigger } : {}),
      // The rider changing today's time is the rider's own change, so today may change too.
      approvedBy: timeChanged.has(today) ? "rider" : trigger ? "auto_rule" : "planner",
    });
    let r = await commit();
    if (!r.ok && full && (steady.length || steadyRest.length)) {
      // The next two days couldn't be kept: plan the fortnight without holding them.
      // (By rule: a second design call would double the cost for two days' difference.)
      outcome = await plan(fixedFull, undefined, null);
      r = await commit();
    }
    if (!r.ok) throw new Error(r.reason === "invalid" ? `Plan failed validation: ${r.validation.findings.map((f) => f.message).join("; ")}` : r.message);
    await d.store.setCursor("horizon_end", to);
    if (designedWeek) await d.store.setCursor("claude_week", nextWeek);
    // A full re-plan doses every new key day from the levels as it plans; the nightly roll-forward
    // keeps days already planned, so it re-checks their doses (e.g. levels easing after a break).
    if (!full) await d.store.enqueue("redose", evening ? { evening: true } : {}, { dedupeKey: `redose:nightly:${today}` });
    // Check the Bolt after every re-plan, not just the first of the day.
    await d.store.enqueue("audit", {}, { dedupeKey: `audit:plan:${job.id}`, runAfter: (d.now ?? Date.now)() + 3 * 60_000 });
    // Only automatic rule changes notify: the rider already knows about changes they asked for,
    // and the nightly roll-forward adds a new day every night.
    if (trigger && !ill && r.written > 0) await safeNotify(d, { title: "Plan changed", body: `${trigger[0]!.toUpperCase()}${trigger.slice(1)}: your next days have been adjusted.`, url: "/#plan", tag: "plan" });
  },

  /** Sunday evening: the week in review (review.ts), read by Today. Rules only, no AI call. */
  async "weekly-review"(_job, d) {
    const today = d.today();
    const rider = await d.rider();
    const ws = weekStart(today);
    const days = range(ws, daysBetween(ws, today) + 1);
    const planned = (await d.store.sessionsBetween(ws, today)).filter((s) => s.status !== "swapped");
    const entries = await d.store.levelEntries(ws, today);
    const byDay = new Map(rider.ctx(today).history.filter((h) => !h.estimated).map((h) => [h.date, h]));
    const rides = (await Promise.all(days.map(async (date) => {
      const day = await d.store.dayRides(date);
      const total = day.reduce((t, r) => t + r.minutes, 0);
      // The day's load shared by time, so a commute's load isn't pinned on the training ride.
      return day.map((r) => ({ date, minutes: r.minutes, commute: r.isCommute, tss: total ? ((byDay.get(date)?.tss ?? 0) * r.minutes) / total : 0 }));
    }))).flat();
    const review = weeklyReview({
      today,
      planned,
      rides,
      scores: Object.fromEntries(entries.filter((e) => e.score !== undefined && e.score !== null).map((e) => [e.date, e.score!])),
      levels: entries.map((e) => ({ name: SYSTEM_NAMES[e.system], before: e.before, after: e.after })),
      ahead: (await d.store.sessionsBetween(today, addDays(today, 13))).filter((s) => s.status === "planned"),
      ctx: rider.ctx(today),
    });
    await d.store.setCursor("weekly_review", JSON.stringify(review));
  },
};

const flaggedOn = (flags: ValidationContext["healthFlags"], date: string) => flags.some((f) => f.startedAt <= date && (!f.clearedAt || date < f.clearedAt));
const returningOn = (flags: ValidationContext["healthFlags"], date: string) => stageOn(returnRamp(flags, date), date) !== null;

/** A missed or failed key session back in the plan where the rules allow, unless it's there already. */
function placeRequired<T extends { date: string; libraryId: string }>(plan: (T & PlanSession & { reason: string })[], ctx: ValidationContext, q: { libraryId: string; reason: string }, open: string[], levels: Awaited<ReturnType<Store["levels"]>>) {
  if (plan.some((s) => s.libraryId === q.libraryId && s.date > ctx.today && s.date <= addDays(ctx.today, 6))) return plan;
  const r = placeKey(plan, ctx, q.libraryId, { open: open.filter((x) => x <= addDays(ctx.today, 7)), reason: q.reason, levels });
  return r ? r.plan.map((s) => ({ ...s, reason: s.reason ?? "" })) as typeof plan : plan;
}

/** Rolling log of the last 50 planner runs (attempts, why any were sent back, time taken), so
 * retries can be spotted and fixed. Best-effort: never fails the job. */
async function logPlannerRun(d: Deps, r: { route: string; full: boolean; outcome: PlannerOutcome; retries: string[][]; ms: number }) {
  try {
    const prev = JSON.parse((await d.store.getCursor("planner_log")) ?? "[]") as unknown[];
    const entry = { at: new Date((d.now ?? Date.now)()).toISOString(), route: r.route, full: r.full, source: r.outcome.source, attempts: r.outcome.attempts, seconds: Math.round(r.ms / 1000), retries: r.retries.map((p) => p.slice(0, 6)), ...(r.outcome.source === "default" ? { why: r.outcome.why.slice(0, 300) } : {}) };
    await d.store.setCursor("planner_log", JSON.stringify([...prev, entry].slice(-50)));
  } catch {
    // diagnostics only
  }
}

async function safeNotify(d: Deps, n: Parameters<Notifier["send"]>[0]) {
  try {
    await d.notify?.send(n);
  } catch {
    // Notifications are best-effort.
  }
}

/** Run one queued job. Retries with backoff (1, 4, 16 min), then marks it failed. */
export async function runOne(d: Deps, hs: Record<string, Handler> = handlers): Promise<Job | null> {
  const now = (d.now ?? Date.now)();
  const job = await d.store.nextJob(now);
  if (!job) return null;
  const h = hs[job.kind];
  try {
    if (!h) throw new Error(`No handler for ${job.kind}`);
    await h(job, d);
    await d.store.finishJob(job.id, true);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const retry = job.attempts < 3 ? now + 60_000 * 4 ** (job.attempts - 1) : undefined;
    await d.store.finishJob(job.id, false, msg, retry);
    // A planning job that has failed for good is never silent: the plan or the Bolt may be stale.
    if (retry === undefined && ["plan-horizon", "rebalance", "refresh-bolt"].includes(job.kind)) {
      await safeNotify(d, { title: "Planning didn't run", body: `${job.kind === "plan-horizon" ? "Tonight's plan update" : job.kind === "rebalance" ? "Rebalancing after your swap" : `Re-sending the week to your ${words(d).unit}`} failed: ${msg.slice(0, 140)}. Your existing plan is unchanged.`, url: "/#plan", tag: `fail-${job.kind}` });
    }
    // The daily Bolt check failing for good (rather than finding a mismatch, which alerts itself)
    // usually means Intervals.icu can't be reached: rides won't sync and the Bolt won't update.
    if (retry === undefined && job.kind === "audit" && !msg.startsWith("Bolt audit")) {
      await safeNotify(d, { title: "Can't reach Intervals.icu", body: `The daily check couldn't connect (${msg.slice(0, 100)}). Rides won't sync and your ${words(d).unit} won't update until it's fixed; check the Intervals.icu connection.`, url: "/#today", tag: "intervals-down" });
    }
  }
  return job;
}

export interface RebalancePayload {
  /** Extra context for the planner, e.g. what the rider reported doing instead. */
  note?: string;
  date: string;
  from: { libraryId: string; params: Record<string, number> } | null;
  to: { libraryId: string; params: Record<string, number> } | null;
}

/** Rebalance the six days after a swap by rule (repair.ts): instant and free. Returns what moved
 * (empty if nothing needed to change). */
export async function rebalanceAfterSwap(d: Deps, payload: RebalancePayload, opts: { notify: boolean }): Promise<{ moved: string[]; summary: string }> {
  const { date, from, to: toSession } = payload;
  const today = d.today();
  const rider = await d.rider();
  const ctx = rider.ctx(today);
  const end = addDays(today, 13);
  const stored = (await d.store.sessionsBetween(today, end)).filter((s) => s.status === "planned");
  const eventDays = new Set(ctx.events.map((e) => e.date));
  const riderChosen = new Set(stored.filter((s) => s.reason === RIDER_SWAP_REASON || s.reason.startsWith(REPORTED_REASON)).map((s) => s.date));
  const open = range(addDays(date, 1), 6).filter((x) => x > today && x <= end && !eventDays.has(x) && !riderChosen.has(x));
  if (open.length === 0) return { moved: [], summary: "" };
  const isKey = (id?: string | null) => Boolean(id && LIBRARY_BY_ID[id]?.isKey);
  const name = (x: { libraryId: string } | null) => (x ? (LIBRARY_BY_ID[x.libraryId]?.name ?? x.libraryId) : "rest");
  const dropped = from && isKey(from.libraryId) && !isKey(toSession?.libraryId) ? from : undefined;
  const added = isKey(toSession?.libraryId) && !isKey(from?.libraryId);
  const current = stored.map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
  // The missed key session isn't put back while easing back from illness or injury.
  const easing = Boolean(activeFlag(ctx.healthFlags) || returnRamp(ctx.healthFlags, today));
  const plan = rebalance(current, ctx, { date, ...(dropped && !easing ? { dropped } : {}), added, open, levels: await d.store.levels(today) }).map((s) => ({ ...s, reason: s.reason ?? "" }));
  const before = new Map(current.filter((s) => open.includes(s.date)).map((s) => [s.date, s]));
  let changed = false;
  const moved = open.flatMap((x) => {
    const a = before.get(x);
    const b = plan.find((s) => s.date === x);
    const same = a && b ? a.libraryId === b.libraryId && sameParams(a.params, b.params) : !a && !b;
    if (!same) changed = true;
    // A dose re-sized under the same name isn't worth a line ("sprints to sprints").
    return same || (a && b && name(a) === name(b)) ? [] : [`${shortDay(x)}: ${a ? name(a) : "rest"} to ${b ? name(b) : "rest"}`];
  });
  if (!changed) return { moved: [], summary: "" };
  const summary = dropped && moved.length ? `${name(dropped)} moved so your week keeps its hard session.` : added && moved.length ? "Another hard session eased, so your week isn't overloaded." : "The days after your change were eased to fit.";
  const r = await commitPlanChange(d.store, d.writer, { plan, from: today, to: end, ctx, reason: summary, rule: "rebalance after swap", approvedBy: "auto_rule", ftp: rider.ftp });
  if (!r.ok) throw new Error(r.reason === "invalid" ? `Rebalance failed validation: ${r.validation.findings.map((f) => f.message).join("; ")}` : r.message);
  if (opts.notify && moved.length) await safeNotify(d, { title: "Week rebalanced", body: `${moved.join("; ")}. ${summary}`, url: "/#plan", tag: "plan" });
  return { moved, summary };
}

/** The block's FTP projection, logged once a week (and when none exists for this block), and
 * projections whose date has passed set against the FTP the rider then had. */
async function logProjection(d: Deps, today: string, rider: Awaited<ReturnType<Deps["rider"]>>) {
  await d.store.resolveProjections(today, rider.ftp);
  const blockId = await d.store.activeBlockId();
  if (blockId === null) return;
  const block = blockOf(rider.skeleton, today);
  // Compliance: planned key sessions in the last 4 weeks (swaps aside) that were ridden: a ride
  // synced that day, or the session scored.
  const from = addDays(today, -28);
  const keyDates = new Set((await d.store.sessionsBetween(from, addDays(today, -1))).filter((s) => s.status !== "swapped" && LIBRARY_BY_ID[s.libraryId]?.isKey).map((s) => s.date));
  const scored = new Set((await d.store.levelEntries(from, addDays(today, -1))).map((e) => e.date));
  let ridden = 0;
  for (const date of keyDates) if (scored.has(date) || (await d.store.dayRides(date)).length > 0) ridden++;
  const compliance = keyDates.size >= 2 ? ridden / keyDates.size : null;
  const p = projectBlock({ goal: rider.goal, ftp: rider.ftp, block, today, compliance });
  if (!p) return;
  // Weekly for the block in hand; a block that rolls on (same block row, new target date) gets
  // its first projection straight away.
  const last = (await d.store.projections(blockId)).at(-1);
  if (last && last.targetDate === p.targetDate && last.madeOn > addDays(today, -7)) return;
  await d.store.logProjection({ blockId, madeOn: today, targetDate: p.targetDate, start: p.from, low: p.low, high: p.high, basis: p.basis });
}

/** One evening nudge for how hard today's training felt (rides and gym/runs without an RPE):
 * session RPE is what readiness and the levels read when the power numbers can't say it. */
async function remindRpe(d: Deps, today: string, now: number) {
  if (londonNow(now).hour < EVENING_HOUR || (await d.store.getCursor("rpe-reminder")) === today) return;
  const rides = (await d.store.dayRides(today)).filter((r) => !r.isCommute && r.minutes >= 20);
  const missingRides = (await Promise.all(rides.map(async (r) => ((await d.store.rpeFor(r.id)) === undefined ? 1 : 0)))).reduce<number>((t, x) => t + x, 0);
  const missingOther = (await d.store.crossTraining(today)).filter((c) => c.date === today && !c.rpe).length;
  if (!missingRides && !missingOther) return;
  await d.store.setCursor("rpe-reminder", today);
  const what = missingRides && missingOther ? "today's ride and other training" : missingRides ? "today's ride" : "today's gym or other training";
  await safeNotify(d, { title: "How hard did it feel?", body: `Rate ${what} (1-10). It helps the plan judge your recovery.`, url: missingRides ? "/#debrief" : "/#today", tag: `rpe-${today}` });
}

/** The rider's RPE for a ride: logged against the ride, or on the day's "done" mark. */
async function rpeOf(d: Deps, activityId: string, date?: string): Promise<number | undefined> {
  return (await d.store.rpeFor(activityId)) ?? (date ? (await d.store.rideMarks(date, date))[0]?.rpe ?? undefined : undefined);
}

/** Move the rider's level for the session's system. A re-scored day (a second upload, an RPE
 * logged after the ride synced) recomputes from the level before that day, and moves the current
 * level by the difference, so it never counts twice and keeps any later sessions' changes. */
async function updateLevel(d: Deps, date: string, planned: StoredSession, activityId: string, facts: RideFacts) {
  const lvl = sessionLevel(planned.libraryId, planned.params);
  if (!lvl || !facts.hasPower) return;
  const sys = lvl.system;
  const levels = await d.store.levels(d.today()); // eased off after a break, for "before"
  const stored = await d.store.levels(); // raw, for saving (decay is applied on read)
  const prior = await d.store.levelEntry(date, sys);
  const before = prior ? prior.before : levels[sys];
  const rpe = await rpeOf(d, activityId, date);
  const plannedS = durationS(buildSession(planned.libraryId, planned.params));
  // Progression is judged on what the session is for: the efforts on a key session, the time
  // ridden on an endurance one. Riding harder or longer than planned lowers the session score
  // but isn't a failure to progress (RPE still catches "far too hard").
  const isKey = Boolean(LIBRARY_BY_ID[planned.libraryId]?.isKey);
  const outcome = isKey && facts.scoreParts?.efforts !== undefined ? { score: Math.round(facts.scoreParts.efforts * 10) } : { completion: facts.durationS / plannedS };
  const scored = nextLevel(before, lvl.level, sys, { ...outcome, ...(rpe ? { rpe } : {}) });
  // While easing back from illness or injury, a short or hard-feeling ride isn't a failure.
  const after = returningOn((await d.rider()).ctx(d.today()).healthFlags, date) ? Math.max(before, scored) : scored;
  // What the app would have said beforehand, from the level before the session: logged so the
  // predictions can be scored against what happened (projection.ts).
  const ready = date >= addDays(d.today(), -1) ? (JSON.parse((await d.store.getCursor("readiness")) ?? "null") as { state?: "green" | "amber" | "red"; at?: string } | null) : null;
  const pred = isKey ? predictDifficulty(lvl.level, before, sys, readinessFor(date, ready)) : null;
  const now = prior ? Math.round(Math.min(10, Math.max(1, stored[sys] + after - prior.after)) * 10) / 10 : after;
  await d.store.saveLevel(
    { date, system: sys, activityId, session: planned.libraryId, sessionLevel: lvl.level, before, after, ...(facts.executionScore !== undefined ? { score: facts.executionScore } : {}), ...(rpe ? { rpe } : {}), ...(pred ? { predicted: pred.label, successPct: pred.successPct } : {}) },
    { ...stored, [sys]: now },
  );
  const was = prior ? stored[sys] : levels[sys];
  if (Math.abs(now - was) >= 0.1) await d.store.enqueue("redose", { systems: [sys], reason: `${SYSTEM_NAMES[sys]} level ${now > was ? "up" : "down"} to ${now.toFixed(1)}` }, { dedupeKey: `redose:${date}:${sys}:${now}` });
}

/** RPE is usually logged after the ride has synced and moved the level, so re-score the last
 * few days' sessions whose RPE has since been logged or changed (checked on every poll). */
async function applyLateRpe(d: Deps) {
  const today = d.today();
  for (const e of await d.store.levelEntries(addDays(today, -3), today)) {
    const rpe = await rpeOf(d, e.activityId, e.date);
    if (rpe === undefined || rpe === e.rpe) continue;
    const a = await d.store.analysis(e.activityId);
    const planned = a?.plannedExternalId ? (await d.store.sessionsBetween(e.date, e.date)).find((s) => s.externalId === a.plannedExternalId) : undefined;
    if (!a || !planned) continue;
    await updateLevel(d, e.date, planned, e.activityId, a.facts);
    // The debrief can now take the RPE into account; quietly, as the rider has already seen one.
    await d.store.enqueue("debrief", { activityId: e.activityId, date: e.date, quiet: true }, { dedupeKey: `debrief:${e.activityId}:rpe:${rpe}` });
  }
}
