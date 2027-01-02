// Store backed by Supabase Postgres (service role, server only), for one rider: RiderDb limits
// every statement to their rows.

import type { Difficulty, Fitness } from "@coach/core";
import type { RideFacts } from "@coach/core";
import type { RiderDb } from "./rider-db";
import { clampParams, decayLevels, isRiderType, startLevels, type Levels, type System } from "@coach/core";
import type { FtpSuggestion, Job, LevelEntry, PlanChange, Store, StoredActivity, CrossTrainingActivity, LoggedProjection, StoredSession, UsageRow } from "./store";

type Row = Record<string, unknown>;

export class SupabaseStore implements Store {
  private readonly userId: string;
  /** Claude is being paid for with the rider's own key, so usage is logged and counted apart. */
  ownKey = false;
  constructor(private readonly db: RiderDb) {
    this.userId = db.userId;
  }

  private check<T>(r: { data: T; error: { message: string } | null }): T {
    if (r.error) throw new Error(r.error.message);
    return r.data;
  }

  async sessionsBetween(from: string, to: string): Promise<StoredSession[]> {
    const rows = this.check(await this.db.from("planned_sessions").select("*").gte("date", from).lte("date", to).order("date")) as Row[];
    return rows.map((r) => ({
      date: r.date as string,
      slot: r.slot as StoredSession["slot"],
      libraryId: r.library_id as string,
      params: clampParams(r.library_id as string, (r.params as Record<string, number>) ?? {}),
      reason: r.reason as string,
      isKey: r.is_key as boolean,
      externalId: r.external_id as string,
      horizonState: r.horizon_state as StoredSession["horizonState"],
      status: r.status as StoredSession["status"],
      ...(r.intervals_event_id != null ? { intervalsEventId: Number(r.intervals_event_id) } : {}),
      ...(r.indoor ? { indoor: true } : {}),
    }));
  }

  // Upsert first, then remove what is no longer in the plan: a failure part-way leaves the old
  // plan (plus some new rows), never an empty fortnight, and ride analyses keep their link.
  async replaceSessions(from: string, to: string, sessions: StoredSession[]) {
    if (sessions.length) {
      this.check(
        await this.db.from("planned_sessions").upsert(
          sessions.map((s) => ({
            user_id: this.userId,
            date: s.date,
            slot: s.slot,
            library_id: s.libraryId,
            params: s.params,
            reason: s.reason,
            is_key: s.isKey,
            horizon_state: s.horizonState,
            external_id: s.externalId,
            intervals_event_id: s.intervalsEventId ?? null,
            status: s.status,
            indoor: Boolean(s.indoor),
          })),
          { onConflict: "user_id,external_id" },
        ),
      );
    }
    const keep = sessions.map((s) => s.externalId);
    let del = this.db.from("planned_sessions").delete().gte("date", from).lte("date", to);
    if (keep.length) del = del.not("external_id", "in", `(${keep.map((k) => `"${k}"`).join(",")})`);
    this.check(await del);
  }

  async logChange(c: PlanChange) {
    this.check(await this.db.from("plan_changes").insert({ user_id: this.userId, before: c.before, after: c.after, reason: c.reason, rule: c.rule ?? null, approved_by: c.approvedBy, created_at: c.at }));
  }

  async lastChangeAt(rule: string): Promise<string | null> {
    const rows = this.check(await this.db.from("plan_changes").select("created_at").eq("rule", rule).order("created_at", { ascending: false }).limit(1)) as Row[];
    return (rows[0]?.created_at as string | undefined) ?? null;
  }

  async changes(): Promise<PlanChange[]> {
    const rows = this.check(await this.db.from("plan_changes").select("*").order("created_at")) as Row[];
    return rows.map((r) => ({ before: r.before as StoredSession[], after: r.after as StoredSession[], reason: r.reason as string, ...(r.rule ? { rule: r.rule as string } : {}), approvedBy: r.approved_by as PlanChange["approvedBy"], at: r.created_at as string }));
  }

  async enqueue(kind: string, payload: Record<string, unknown> = {}, opts: { dedupeKey?: string; runAfter?: number } = {}): Promise<Job | null> {
    const r = await this.db
      .from("jobs")
      .insert({ kind, payload, run_after: new Date(opts.runAfter ?? Date.now()).toISOString(), dedupe_key: opts.dedupeKey ?? null })
      .select("*")
      .maybeSingle();
    if (r.error) {
      if (/duplicate key/i.test(r.error.message)) return null; // dedupe_key is unique
      throw new Error(r.error.message);
    }
    return r.data ? toJob(r.data as Row) : null;
  }

  async nextJob(now: number): Promise<Job | null> {
    // A worker killed mid-job (wall-clock limit) leaves it "running": requeue it after 5 minutes,
    // or fail it after three attempts, so it can't block its dedupe key for ever.
    const stale = new Date(now - 5 * 60_000).toISOString();
    this.check(await this.db.from("jobs").update({ status: "failed", last_error: "Timed out three times" }).eq("status", "running").lt("run_after", stale).gte("attempts", 3));
    this.check(await this.db.from("jobs").update({ status: "queued", last_error: "Worker stopped mid-job; retrying" }).eq("status", "running").lt("run_after", stale).lt("attempts", 3));
    const rows = this.check(await this.db.from("jobs").select("*").eq("status", "queued").lte("run_after", new Date(now).toISOString()).order("run_after").limit(1)) as Row[];
    const row = rows[0];
    if (!row) return null;
    // Claim it only if still queued, so two workers never run the same job.
    const claimed = this.check(await this.db.from("jobs").update({ status: "running", attempts: (row.attempts as number) + 1, run_after: new Date(now).toISOString() }).eq("id", row.id).eq("status", "queued").select("*")) as Row[];
    return claimed[0] ? toJob(claimed[0]) : null;
  }

  async finishJob(id: number, ok: boolean, error?: string, retryAt?: number) {
    const patch = ok ? { status: "done" } : retryAt !== undefined ? { status: "queued", run_after: new Date(retryAt).toISOString(), last_error: error ?? null } : { status: "failed", last_error: error ?? null };
    this.check(await this.db.from("jobs").update(patch).eq("id", id));
  }

  async jobs(): Promise<Job[]> {
    return (this.check(await this.db.from("jobs").select("*").order("id")) as Row[]).map(toJob);
  }

  async getCursor(name: string) {
    const r = this.check(await this.db.from("app_state").select("value").eq("key", `cursor:${name}`).maybeSingle()) as Row | null;
    return (r?.value as string) ?? null;
  }

  async setCursor(name: string, value: string) {
    this.check(await this.db.from("app_state").upsert({ key: `cursor:${name}`, value, updated_at: new Date().toISOString() }));
  }

  async saveCrossTraining(a: CrossTrainingActivity) {
    const had = this.check(await this.db.from("cross_training").select("intervals_id, rpe").eq("intervals_id", a.intervalsId).maybeSingle()) as Row | null;
    const row = { intervals_id: a.intervalsId, user_id: this.userId, date: a.date, start_local: a.startLocal ?? null, sport: a.sport, minutes: a.minutes, load: a.load };
    // The rider's own RPE in the app wins; Intervals.icu's fills it when there's none.
    this.check(await this.db.from("cross_training").upsert({ ...row, rpe: (had?.rpe as number | null) ?? a.rpe ?? null }));
    return !had;
  }

  async crossTraining(since: string) {
    const rows = this.check(await this.db.from("cross_training").select("*").gte("date", since)) as Row[];
    return rows.map((r) => ({ intervalsId: r.intervals_id as string, date: r.date as string, sport: r.sport as string, minutes: r.minutes as number, load: (r.load as number | null) ?? null, rpe: (r.rpe as number | null) ?? null, ...(r.start_local ? { startLocal: String(r.start_local) } : {}) }));
  }

  async saveActivity(a: StoredActivity) {
    const r = await this.db.from("activities").insert({
      intervals_id: a.intervalsId,
      user_id: this.userId,
      start_utc: `${a.startLocal ?? `${a.date}T00:00:00`}Z`, // local time, stored as-is for ordering
      duration_s: a.minutes * 60,
      tss: a.tss,
      is_commute: a.isCommute,
      has_power: a.hasPower,
      summary: {},
    });
    if (r.error) {
      if (/duplicate key/i.test(r.error.message)) return false;
      throw new Error(r.error.message);
    }
    return true;
  }

  async saveAnalysis(activityId: string, plannedExternalId: string | null, facts: RideFacts) {
    let plannedId: number | null = null;
    if (plannedExternalId) {
      const p = this.check(await this.db.from("planned_sessions").select("id").eq("external_id", plannedExternalId).maybeSingle()) as Row | null;
      plannedId = (p?.id as number) ?? null;
    }
    this.check(
      await this.db.from("activity_analysis").upsert({ activity_id: activityId, user_id: this.userId, planned_session_id: plannedId, facts: { ...facts, plannedExternalId }, execution_score: facts.executionScore ?? null, flags: facts.flags }),
    );
  }

  async analysis(activityId: string) {
    const r = this.check(await this.db.from("activity_analysis").select("facts").eq("activity_id", activityId).maybeSingle()) as Row | null;
    if (!r) return null;
    const facts = r.facts as RideFacts & { plannedExternalId?: string | null };
    return { plannedExternalId: facts.plannedExternalId ?? null, facts };
  }

  async logUsage(u: UsageRow) {
    this.check(await this.db.from("llm_usage").insert({ user_id: this.userId, route: u.route, model: u.model, input_tokens: u.input, output_tokens: u.output, cache_read_tokens: u.cacheRead, cache_write_tokens: u.cacheWrite, cost_gbp: u.costGbp, own_key: this.ownKey, created_at: u.at }));
  }

  async saveDebrief(activityId: string, verdict: unknown, model: string) {
    this.check(await this.db.from("debriefs").upsert({ activity_id: activityId, user_id: this.userId, verdict, model, created_at: new Date().toISOString() }));
  }

  async suggestFtp(x: FtpSuggestion) {
    // One open suggestion at a time: a newer one replaces any still pending.
    this.check(await this.db.from("ftp_suggestions").update({ status: "dismissed", decided_at: new Date().toISOString() }).eq("status", "pending"));
    this.check(await this.db.from("ftp_suggestions").insert({ user_id: this.userId, ftp_w: x.ftp, previous_w: x.previous, source: x.source, activity_id: x.activityId, evidence: x.evidence }));
  }

  async durabilitySince(date: string) {
    const rows = this.check(await this.db.from("activity_analysis").select("facts, activities!inner(start_utc)").gte("activities.start_utc", `${date}T00:00:00Z`).not("facts->durability", "is", null)) as Row[];
    return rows.flatMap((r) => {
      const d = (r.facts as { durability?: { afterKj: number; best5: number; best20?: number } }).durability;
      const a = r.activities as { start_utc: string } | { start_utc: string }[];
      const start = (Array.isArray(a) ? a[0] : a)?.start_utc;
      return d && start ? [{ date: String(start).slice(0, 10), ...d }] : [];
    });
  }

  async setDurability(activityId: string, d: { afterKj: number; best5: number; best20?: number }) {
    const r = this.check(await this.db.from("activity_analysis").select("facts").eq("activity_id", activityId).maybeSingle()) as Row | null;
    if (!r) return;
    this.check(await this.db.from("activity_analysis").update({ facts: { ...(r.facts as object), durability: d } }).eq("activity_id", activityId));
  }

  async activeBlockId() {
    const r = this.check(await this.db.from("blocks").select("id").eq("status", "active").order("start_date", { ascending: false }).limit(1).maybeSingle()) as Row | null;
    return r ? Number(r.id) : null;
  }

  async logProjection(p: LoggedProjection) {
    this.check(await this.db.from("predictions").upsert({ user_id: this.userId, block_id: p.blockId, metric: "ftp", made_on: p.madeOn, target_date: p.targetDate, start_value: p.start, low: p.low, high: p.high, basis: p.basis }, { onConflict: "block_id,metric,made_on" }));
  }

  async projections(blockId?: number) {
    let q = this.db.from("predictions").select("*").eq("metric", "ftp").not("made_on", "is", null).order("made_on");
    if (blockId !== undefined) q = q.eq("block_id", blockId);
    const rows = this.check(await q) as Row[];
    return rows.map((r) => ({ blockId: Number(r.block_id), madeOn: r.made_on as string, targetDate: r.target_date as string, start: Number(r.start_value), low: Number(r.low), high: Number(r.high), actual: r.actual == null ? null : Number(r.actual), basis: (r.basis as string[]) ?? [] }));
  }

  async resolveProjections(today: string, ftp: number) {
    const open = this.check(await this.db.from("predictions").select("id, target_date").eq("metric", "ftp").lt("target_date", today).is("actual", null)) as Row[];
    for (const r of open) {
      const on = this.check(await this.db.from("fitness_estimates").select("ftp_w").lte("date", r.target_date as string).order("date", { ascending: false }).limit(1).maybeSingle()) as Row | null;
      this.check(await this.db.from("predictions").update({ actual: on ? Number(on.ftp_w) : ftp }).eq("id", r.id as number));
    }
    return open.length;
  }

  async saveFitness(f: Fitness) {
    this.check(await this.db.from("fitness_estimates").upsert({ user_id: this.userId, date: f.at, ftp_w: f.ftp, ftp_estimate: f.ftpEstimate, cp_w: f.cp, w_prime_j: f.wPrime, durability_pct: f.durability?.pct ?? null, direction: f.direction, evidence: f.evidence }));
  }

  async ridesOn(date: string) {
    const rows = this.check(await this.db.from("activities").select("intervals_id, activity_analysis(execution_score)").gte("start_utc", `${date}T00:00:00Z`).lt("start_utc", `${date}T23:59:59Z`)) as Row[];
    return rows.map((r) => {
      const an = r.activity_analysis as { execution_score: number | null }[] | { execution_score: number | null } | null;
      const score = (Array.isArray(an) ? an[0] : an)?.execution_score;
      return score == null ? { id: r.intervals_id as string } : { id: r.intervals_id as string, executionScore: score };
    });
  }

  async rideMarks(from: string, to: string) {
    const rows = this.check(await this.db.from("ride_marks").select("date, rpe, marked_at, alerted, kind, minutes").gte("date", from).lte("date", to)) as Row[];
    return rows.map((r) => ({ date: r.date as string, rpe: (r.rpe as number | null) ?? null, markedAt: r.marked_at as string, alerted: Boolean(r.alerted), kind: (r.kind as string | null) ?? null, minutes: (r.minutes as number | null) ?? null }));
  }

  async markAlerted(date: string) {
    this.check(await this.db.from("ride_marks").update({ alerted: true }).eq("date", date));
  }

  async levels(today?: string): Promise<Levels> {
    const r = this.check(await this.db.from("progression").select("levels").maybeSingle()) as Row | null;
    // Nothing scored yet: progression starts where the rider's type says.
    const type = r ? null : ((await this.db.from("profile").select("rider_type").maybeSingle()).data as Row | null)?.rider_type;
    const levels = { ...startLevels(isRiderType(type) ? type : null), ...((r?.levels as Partial<Levels>) ?? {}) };
    if (!today) return levels;
    const log = this.check(await this.db.from("progression_log").select("system, date").order("date", { ascending: false }).limit(200)) as Row[];
    const last: Partial<Record<System, string>> = {};
    for (const x of log) last[x.system as System] ??= x.date as string;
    return decayLevels(levels, last, today);
  }

  async levelEntry(date: string, system: System): Promise<LevelEntry | null> {
    return (await this.levelEntries(date, date)).find((e) => e.system === system) ?? null;
  }

  async levelEntries(from: string, to: string): Promise<LevelEntry[]> {
    const rows = this.check(await this.db.from("progression_log").select("*").gte("date", from).lte("date", to)) as Row[];
    return rows.map((r) => ({ date: r.date as string, system: r.system as System, activityId: r.activity_id as string, session: r.session as string, sessionLevel: Number(r.session_level), before: Number(r.before), after: Number(r.after), ...(r.score != null ? { score: r.score as number } : {}), ...(r.rpe != null ? { rpe: r.rpe as number } : {}), ...(r.predicted != null ? { predicted: r.predicted as Difficulty, successPct: Number(r.success_pct) } : {}) }));
  }

  async undoLevels(date: string) {
    const rows = this.check(await this.db.from("progression_log").select("system, before").eq("date", date)) as Row[];
    if (!rows.length) return;
    const levels = await this.levels();
    for (const r of rows) levels[r.system as System] = Number(r.before);
    this.check(await this.db.from("progression").upsert({ user_id: this.userId, levels, updated_at: new Date().toISOString() }));
    this.check(await this.db.from("progression_log").delete().eq("date", date));
  }

  async saveLevel(e: LevelEntry, levels: Levels) {
    this.check(await this.db.from("progression_log").upsert({ user_id: this.userId, date: e.date, system: e.system, activity_id: e.activityId, session: e.session, session_level: e.sessionLevel, before: e.before, after: e.after, score: e.score ?? null, rpe: e.rpe ?? null, predicted: e.predicted ?? null, success_pct: e.successPct ?? null }, { onConflict: "user_id,date,system" }));
    this.check(await this.db.from("progression").upsert({ user_id: this.userId, levels, updated_at: new Date().toISOString() }));
  }

  async setCommute(activityId: string, commute: boolean) {
    const r = this.check(await this.db.from("activities").update({ is_commute: commute }).eq("intervals_id", activityId).neq("is_commute", commute).select("intervals_id")) as Row[];
    return r.length > 0;
  }

  async dayRides(date: string) {
    const rows = this.check(await this.db.from("activities").select("intervals_id, duration_s, is_commute, start_utc").gte("start_utc", `${date}T00:00:00Z`).lte("start_utc", `${date}T23:59:59Z`).order("start_utc")) as Row[];
    return rows.map((r) => ({ id: r.intervals_id as string, minutes: Math.round((r.duration_s as number) / 60), isCommute: Boolean(r.is_commute), startLocal: String(r.start_utc).slice(0, 19) }));
  }

  async rpeFor(activityId: string) {
    const r = this.check(await this.db.from("rpe").select("value").eq("activity_id", activityId).maybeSingle()) as Row | null;
    return (r?.value as number) ?? undefined;
  }

  async usageSince(isoDate: string): Promise<UsageRow[]> {
    const rows = this.check(await this.db.from("llm_usage").select("*").eq("own_key", this.ownKey).gte("created_at", isoDate)) as Row[];
    return rows.map((r) => ({ route: r.route as string, model: r.model as string, input: r.input_tokens as number, output: r.output_tokens as number, cacheRead: r.cache_read_tokens as number, cacheWrite: r.cache_write_tokens as number, costGbp: Number(r.cost_gbp), at: r.created_at as string }));
  }
}

function toJob(r: Row): Job {
  return {
    id: Number(r.id),
    kind: r.kind as string,
    payload: (r.payload as Record<string, unknown>) ?? {},
    status: r.status as Job["status"],
    attempts: r.attempts as number,
    runAfter: Date.parse(r.run_after as string),
    ...(r.last_error ? { lastError: r.last_error as string } : {}),
    ...(r.dedupe_key ? { dedupeKey: r.dedupe_key as string } : {}),
  };
}
