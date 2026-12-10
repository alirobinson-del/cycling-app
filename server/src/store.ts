import type { Difficulty, Fitness } from "@coach/core";
import { decayLevels, DEFAULT_LEVELS, type Levels, type System } from "@coach/core";
// Persistence interface for the server. SupabaseStore implements it in production (M1 deploy);
// MemoryStore backs the tests and local dry runs. Mirrors supabase/migrations tables.

import type { PlannedSessionInput, RideFacts } from "@coach/core";

export interface StoredSession extends PlannedSessionInput {
  externalId: string;
  horizonState: "committed" | "draft";
  intervalsEventId?: number;
  reason: string;
  isKey: boolean;
  status: "planned" | "done" | "missed" | "swapped";
  /** Sent as an indoor (virtual) ride: the rider set this day indoors. */
  indoor?: boolean;
}

export interface PlanChange {
  before: StoredSession[];
  after: StoredSession[];
  reason: string;
  rule?: string;
  approvedBy: "rider" | "rider_external" | "auto_rule" | "planner";
  at: string;
}

export type JobStatus = "queued" | "running" | "done" | "failed";

export interface Job {
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  runAfter: number; // epoch ms
  lastError?: string;
  dedupeKey?: string;
}

export interface RideMark {
  date: string;
  rpe: number | null;
  markedAt: string;
  alerted: boolean;
  /** Set when the rider did something other than the planned session. */
  kind?: string | null;
  minutes?: number | null;
}

export interface LevelEntry {
  date: string;
  system: System;
  activityId: string;
  session: string;
  sessionLevel: number;
  before: number;
  after: number;
  score?: number;
  rpe?: number;
  /** Difficulty predicted from the levels before the session (projection.ts), key sessions only. */
  predicted?: Difficulty;
  successPct?: number;
}

/** A logged block projection (projection.ts) and, once its date has passed, the FTP it met. */
export interface LoggedProjection {
  blockId: number;
  madeOn: string;
  targetDate: string;
  start: number;
  low: number;
  high: number;
  actual?: number | null;
  basis: string[];
}

export interface CrossTrainingActivity {
  intervalsId: string;
  date: string;
  startLocal?: string;
  sport: string;
  minutes: number;
  load: number | null;
  rpe?: number | null;
}

export interface StoredActivity {
  intervalsId: string;
  date: string;
  minutes: number;
  tss: number | null;
  isCommute: boolean;
  hasPower: boolean;
  /** Local start time, e.g. 2026-11-28T09:12:00 (orders rides within a day). */
  startLocal?: string;
}

export interface Store {
  sessionsBetween(from: string, to: string): Promise<StoredSession[]>;
  replaceSessions(from: string, to: string, sessions: StoredSession[]): Promise<void>;
  logChange(c: PlanChange): Promise<void>;
  changes(): Promise<PlanChange[]>;
  /** When a change with this rule was last logged (ISO), or null. */
  lastChangeAt(rule: string): Promise<string | null>;

  enqueue(kind: string, payload?: Record<string, unknown>, opts?: { dedupeKey?: string; runAfter?: number }): Promise<Job | null>;
  nextJob(now: number): Promise<Job | null>;
  finishJob(id: number, ok: boolean, error?: string, retryAt?: number): Promise<void>;
  jobs(): Promise<Job[]>;

  getCursor(name: string): Promise<string | null>;
  setCursor(name: string, value: string): Promise<void>;
  saveActivity(a: StoredActivity): Promise<boolean>; // false if already known
  /** A non-bike session (gym, run...) Intervals.icu synced; true if new. Keeps the rider's RPE and tag. */
  saveCrossTraining(a: CrossTrainingActivity): Promise<boolean>;
  /** Non-bike sessions on or after a date. */
  crossTraining(since: string): Promise<CrossTrainingActivity[]>;
  /** Update the commute flag; true if it changed. */
  setCommute(activityId: string, commute: boolean): Promise<boolean>;
  saveAnalysis(activityId: string, plannedExternalId: string | null, facts: RideFacts): Promise<void>;
  analysis(activityId: string): Promise<{ plannedExternalId: string | null; facts: RideFacts } | null>;
  logUsage(u: UsageRow): Promise<void>;
  saveDebrief(activityId: string, verdict: unknown, model: string): Promise<void>;
  suggestFtp(s: FtpSuggestion): Promise<void>;
  /** Durability measures (RideFacts.durability) from rides on or after a date. */
  durabilitySince(date: string): Promise<{ date: string; afterKj: number; best5: number; best20?: number }[]>;
  /** Add a durability measure to a ride already analysed (backfill). */
  setDurability(activityId: string, d: { afterKj: number; best5: number; best20?: number }): Promise<void>;
  /** The active block's id, if there is one. */
  activeBlockId(): Promise<number | null>;
  /** Log a block projection (one per block a day; a same-day repeat replaces it). */
  logProjection(p: LoggedProjection): Promise<void>;
  projections(blockId?: number): Promise<LoggedProjection[]>;
  /** Fill in the FTP on projections whose target date has passed: the FTP in effect on that date
   * (the day's fitness record), else `ftp`. */
  resolveProjections(today: string, ftp: number): Promise<number>;
  /** Today's fitness estimate (one row a day). */
  saveFitness(f: Fitness): Promise<void>;
  /** Rides on a date with their execution score, if analysed. */
  ridesOn(date: string): Promise<{ id: string; executionScore?: number }[]>;
  /** "Done it" marks from the app between two dates. */
  rideMarks(from: string, to: string): Promise<RideMark[]>;
  markAlerted(date: string): Promise<void>;
  /** Progression levels per energy system (defaults until a session has been recorded). */
  /** With `today`, levels ease off after a break (decayLevels). */
  levels(today?: string): Promise<Levels>;
  /** The level change already recorded for a date and system (a re-analysed day replaces it). */
  levelEntry(date: string, system: System): Promise<LevelEntry | null>;
  levelEntries(from: string, to: string): Promise<LevelEntry[]>;
  saveLevel(entry: LevelEntry, levels: Levels): Promise<void>;
  /** Undo the level changes recorded for a date (e.g. the session wasn't what was ridden). */
  undoLevels(date: string): Promise<void>;
  /** All rides on a date, in start order. */
  dayRides(date: string): Promise<{ id: string; minutes: number; isCommute: boolean; startLocal: string }[]>;
  rpeFor(activityId: string): Promise<number | undefined>;
  usageSince(isoDate: string): Promise<UsageRow[]>;
}

export interface FtpSuggestion {
  ftp: number;
  previous: number;
  source: "test" | "effort" | "model";
  activityId: string | null;
  evidence: Record<string, unknown>;
}

export interface UsageRow {
  route: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  costGbp: number;
  at: string;
}

export class MemoryStore implements Store {
  sessions: StoredSession[] = [];
  changeLog: PlanChange[] = [];
  jobList: Job[] = [];
  cursors = new Map<string, string>();
  activities = new Map<string, StoredActivity>();
  analyses = new Map<string, { plannedExternalId: string | null; facts: RideFacts }>();
  usage: UsageRow[] = [];
  debriefs = new Map<string, { verdict: unknown; model: string }>();
  rpes = new Map<string, number>();
  ftpSuggestions: FtpSuggestion[] = [];
  private seq = 1;

  async sessionsBetween(from: string, to: string) {
    return this.sessions.filter((s) => s.date >= from && s.date <= to).map((s) => ({ ...s }));
  }
  async replaceSessions(from: string, to: string, sessions: StoredSession[]) {
    this.sessions = [...this.sessions.filter((s) => s.date < from || s.date > to), ...sessions.map((s) => ({ ...s }))];
  }
  async logChange(c: PlanChange) {
    this.changeLog.push(c);
  }
  async lastChangeAt(rule: string) {
    return this.changeLog.filter((c) => c.rule === rule).map((c) => c.at).sort().at(-1) ?? null;
  }

  async changes() {
    return [...this.changeLog];
  }
  async enqueue(kind: string, payload: Record<string, unknown> = {}, opts: { dedupeKey?: string; runAfter?: number } = {}) {
    if (opts.dedupeKey && this.jobList.some((j) => j.dedupeKey === opts.dedupeKey)) return null;
    const job: Job = { id: this.seq++, kind, payload, status: "queued", attempts: 0, runAfter: opts.runAfter ?? 0, ...(opts.dedupeKey ? { dedupeKey: opts.dedupeKey } : {}) };
    this.jobList.push(job);
    return job;
  }
  async nextJob(now: number) {
    for (const x of this.jobList) {
      if (x.status === "running" && x.runAfter < now - 5 * 60_000) Object.assign(x, x.attempts >= 3 ? { status: "failed", lastError: "Timed out three times" } : { status: "queued" });
    }
    const j = this.jobList.filter((x) => x.status === "queued" && x.runAfter <= now).sort((a, b) => a.runAfter - b.runAfter || a.id - b.id)[0];
    if (!j) return null;
    j.status = "running";
    j.attempts++;
    j.runAfter = now; // marks when it started, for stale-job recovery
    return { ...j };
  }
  async finishJob(id: number, ok: boolean, error?: string, retryAt?: number) {
    const j = this.jobList.find((x) => x.id === id)!;
    if (ok) j.status = "done";
    else if (retryAt !== undefined) Object.assign(j, { status: "queued", runAfter: retryAt, lastError: error });
    else Object.assign(j, { status: "failed", lastError: error });
  }
  async jobs() {
    return this.jobList.map((j) => ({ ...j }));
  }
  async getCursor(name: string) {
    return this.cursors.get(name) ?? null;
  }
  async setCursor(name: string, value: string) {
    this.cursors.set(name, value);
  }
  cross = new Map<string, CrossTrainingActivity>();
  async saveCrossTraining(a: CrossTrainingActivity) {
    const had = this.cross.get(a.intervalsId);
    this.cross.set(a.intervalsId, { ...a, rpe: had?.rpe ?? a.rpe ?? null });
    return !had;
  }
  async crossTraining(since: string) {
    return [...this.cross.values()].filter((c) => c.date >= since);
  }
  async saveActivity(a: StoredActivity) {
    if (this.activities.has(a.intervalsId)) return false;
    this.activities.set(a.intervalsId, a);
    return true;
  }
  async setCommute(activityId: string, commute: boolean) {
    const a = this.activities.get(activityId);
    if (!a || a.isCommute === commute) return false;
    a.isCommute = commute;
    return true;
  }
  async saveAnalysis(activityId: string, plannedExternalId: string | null, facts: RideFacts) {
    this.analyses.set(activityId, { plannedExternalId, facts });
  }
  async analysis(activityId: string) {
    return this.analyses.get(activityId) ?? null;
  }
  async logUsage(u: UsageRow) {
    this.usage.push(u);
  }
  async saveDebrief(activityId: string, verdict: unknown, model: string) {
    this.debriefs.set(activityId, { verdict, model });
  }
  async rpeFor(activityId: string) {
    return this.rpes.get(activityId);
  }
  durability: { date: string; afterKj: number; best5: number; best20?: number }[] = [];
  fitness: Fitness[] = [];
  async durabilitySince(date: string) {
    return this.durability.filter((d) => d.date >= date);
  }
  async setDurability(activityId: string, d: { afterKj: number; best5: number; best20?: number }) {
    const date = this.activities.get(activityId)?.date ?? "";
    this.durability = [...this.durability.filter((x) => x.date !== date), { date, ...d }];
  }
  blockId: number | null = null;
  projectionLog: LoggedProjection[] = [];
  async activeBlockId() {
    return this.blockId;
  }
  async logProjection(p: LoggedProjection) {
    this.projectionLog = [...this.projectionLog.filter((x) => !(x.blockId === p.blockId && x.madeOn === p.madeOn)), p];
  }
  async projections(blockId?: number) {
    return this.projectionLog.filter((p) => blockId === undefined || p.blockId === blockId).sort((a, b) => a.madeOn.localeCompare(b.madeOn)).map((p) => ({ ...p }));
  }
  async resolveProjections(today: string, ftp: number) {
    let n = 0;
    for (const p of this.projectionLog) {
      if (!p.targetDate || p.targetDate >= today || (p.actual !== undefined && p.actual !== null)) continue;
      // The FTP in effect on the target date, from the day's fitness record if there is one.
      p.actual = [...this.fitness].filter((f) => f.at <= p.targetDate).sort((a, b) => a.at.localeCompare(b.at)).at(-1)?.ftp ?? ftp;
      n++;
    }
    return n;
  }
  async saveFitness(f: Fitness) {
    this.fitness = [...this.fitness.filter((x) => x.at !== f.at), f];
  }
  async suggestFtp(x: FtpSuggestion) {
    this.ftpSuggestions.push(x);
  }
  async ridesOn(date: string) {
    return [...this.activities.values()].filter((a) => a.date === date).map((a) => {
      const score = this.analyses.get(a.intervalsId)?.facts.executionScore;
      return score === undefined ? { id: a.intervalsId } : { id: a.intervalsId, executionScore: score };
    });
  }
  marks: RideMark[] = [];
  levelState: Levels = { ...DEFAULT_LEVELS };
  levelLog: LevelEntry[] = [];
  async levels(today?: string) {
    if (!today) return { ...this.levelState };
    const last: Partial<Record<System, string>> = {};
    for (const e of this.levelLog) if (!last[e.system] || e.date > last[e.system]!) last[e.system] = e.date;
    return decayLevels(this.levelState, last, today);
  }
  async levelEntry(date: string, system: System) {
    return this.levelLog.find((e) => e.date === date && e.system === system) ?? null;
  }
  async levelEntries(from: string, to: string) {
    return this.levelLog.filter((e) => e.date >= from && e.date <= to);
  }
  async undoLevels(date: string) {
    for (const e of this.levelLog.filter((x) => x.date === date)) this.levelState[e.system] = e.before;
    this.levelLog = this.levelLog.filter((x) => x.date !== date);
  }
  async saveLevel(entry: LevelEntry, levels: Levels) {
    this.levelLog = [...this.levelLog.filter((e) => !(e.date === entry.date && e.system === entry.system)), entry];
    this.levelState = { ...levels };
  }
  async rideMarks(from: string, to: string) {
    return this.marks.filter((m) => m.date >= from && m.date <= to);
  }
  async markAlerted(date: string) {
    for (const m of this.marks) if (m.date === date) m.alerted = true;
  }
  async dayRides(date: string) {
    return [...this.activities.values()]
      .filter((a) => a.date === date)
      .map((a) => ({ id: a.intervalsId, minutes: a.minutes, isCommute: a.isCommute, startLocal: a.startLocal ?? `${a.date}T00:00:00` }))
      .sort((a, b) => a.startLocal.localeCompare(b.startLocal));
  }
  async usageSince(isoDate: string) {
    return this.usage.filter((u) => u.at >= isoDate);
  }
}
