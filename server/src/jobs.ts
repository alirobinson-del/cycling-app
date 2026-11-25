// Background jobs (spec 3 and 4.2): one step per call so each fits an Edge Function's time limit.
// poll-activities -> analyse (one per ride) ; plan-horizon (nightly) -> commitPlanChange.

import { addDays, analyseRide, buildSession, type GoalType, planHorizon, type SkeletonWeek, type ValidationContext } from "@coach/core";
import { commitPlanChange } from "./commit";
import type { IntervalsClient } from "./intervals";
import type { IntervalsWriter } from "./intervals-write";
import type { Job, Store } from "./store";

export interface Deps {
  store: Store;
  intervals: IntervalsClient;
  writer: Pick<IntervalsWriter, "upsertEvents" | "deleteEvent">;
  /** Rider settings and plan context, loaded from the database by the caller. */
  rider: () => Promise<{ ftp: number; maxHr: number; goal: GoalType; skeleton: SkeletonWeek[]; ctx: (today: string) => ValidationContext }>;
  today: () => string; // Europe/London date
  now?: () => number;
}

export type Handler = (job: Job, d: Deps) => Promise<void>;

export const handlers: Record<string, Handler> = {
  /** Spec 4.2: the guaranteed path. List rides since the cursor and queue an analysis for each new one. */
  async "poll-activities"(_job, d) {
    const today = d.today();
    const since = (await d.store.getCursor("activities")) ?? addDays(today, -14);
    const acts = await d.intervals.activities(since, today);
    for (const a of acts) {
      if (!/Ride/.test(a.type)) continue;
      const isNew = await d.store.saveActivity({
        intervalsId: a.id,
        date: a.start_date_local.slice(0, 10),
        minutes: Math.round((a.moving_time ?? 0) / 60),
        tss: a.icu_training_load ?? null,
        isCommute: Boolean(a.commute),
        hasPower: Boolean(a.icu_weighted_avg_watts),
      });
      if (isNew) await d.store.enqueue("analyse", { activityId: a.id, date: a.start_date_local.slice(0, 10) }, { dedupeKey: `analyse:${a.id}` });
    }
    await d.store.setCursor("activities", addDays(today, -1)); // overlap a day; saveActivity dedupes
  },

  /** Analyse one ride against the session planned for that day. */
  async analyse(job, d) {
    const { activityId, date } = job.payload as { activityId: string; date: string };
    const rider = await d.rider();
    const planned = (await d.store.sessionsBetween(date, date)).find((s) => s.status === "planned" || s.status === "done");
    const streams = await d.intervals.streams(activityId);
    const plan = planned ? buildSession(planned.libraryId, planned.params) : null;
    const facts = analyseRide({ watts: streams.watts, heartrate: streams.heartrate }, plan, { ftp: rider.ftp, maxHr: rider.maxHr });
    await d.store.saveAnalysis(activityId, planned?.externalId ?? null, facts);
    await d.store.enqueue("debrief", { activityId }, { dedupeKey: `debrief:${activityId}` }); // Claude verdict, M3
  },

  /** Facts-only debrief for M1: the analysis is the debrief. M3 adds the Claude verdict here. */
  async debrief(job, d) {
    const { activityId } = job.payload as { activityId: string };
    if (!(await d.store.analysis(activityId))) throw new Error(`No analysis for ${activityId} yet`);
  },

  /** Nightly: rebuild the 14-day horizon from default weeks and commit it (Claude planner replaces this in M2). */
  async "plan-horizon"(_job, d) {
    const today = d.today();
    const rider = await d.rider();
    const ctx = rider.ctx(today);
    const { days } = planHorizon({ today, goal: rider.goal, skeleton: rider.skeleton, ctx });
    const plan = days.flatMap((x) => x.sessions).map((s) => ({ ...s, reason: "Standard week from your plan." }));
    const r = await commitPlanChange(d.store, d.writer, { plan, from: today, to: addDays(today, 13), ctx, reason: "Nightly 14-day plan", approvedBy: "planner" });
    if (!r.ok) throw new Error(r.reason === "invalid" ? `Plan failed validation: ${r.validation.findings.map((f) => f.message).join("; ")}` : r.message);
  },
};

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
  }
  return job;
}
