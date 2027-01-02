// App state for M1: kept on the device until Supabase is connected (spec M1/M2).
// Everything derived (skeleton, 14-day horizon, validation) comes from @coach/core.

import {
  addDays,
  type GoalType,
  DEFAULT_LEVELS,
  DEVICE_WORDS,
  expandPatterns,
  type TrainingPattern,
  type Levels,
  LIBRARY_BY_ID,
  planHorizon,
  activeFlag,
  type HealthFlag,
  type PlannedSessionInput,
  range,
  type RiderStyle,
  shapeWeeks,
  sameParams,
  sessionTitle,
  type SkeletonWeek,
  plannedSkeleton,
  fitToAvailability,
  type TrainingEvent,
  validate,
  type ValidationContext,
  weekStart,
} from "@coach/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CheckinField, planStatus, readinessStatus, type ReadinessStatus, submitCheckin, reportRideApi, requestReplan, syncFtp, swapRide } from "./coachApi";
import { type Account, accountCall, loadAccount } from "./account";
import { loadHealthFlags, currentSession, loadLevels, loadPlanned, loadSettings, saveSettings, setDayMinutes, setIndoorDay, supabase } from "./remote";

export interface PlanSettings {
  goal: GoalType;
  hours: number;
  start: string; // Monday the block started
  eventDate?: string;
}

export interface Settings {
  ftp: number;
  weightKg: number;
  maxHr: number;
  /** Sets the default recovery cadence (4+1 under 40, 3+1 in the 40s, 2+1 from 50). */
  birthYear?: number;
  sound: boolean;
  /** Minutes available Monday..Sunday. */
  week: number[];
  /** One-off time available on a specific date (minutes), overriding the week. */
  dayMinutes: Record<string, number>;
  /** Dates the rider will ride indoors on the trainer. */
  indoorDays?: string[];
  /** The rider has confirmed their weight (W/kg and the power profile depend on it). */
  weightConfirmed?: boolean;
  /** Riding Intervals.icu hasn't seen (hours a week, mostly easy) and until when it counts. */
  untrackedHours: number;
  untrackedUntil?: string;
  /** Rides the rider has marked done, with RPE, until the ride syncs (by date). */
  done: Record<string, { rpe: number; at: string }>;
  /** Non-bike routine (gym, runs, swims...) by weekday or date, each for part of the season. */
  gym: TrainingPattern[];
  plan: PlanSettings;
  /** How much training the plan may ask for and how fast it builds. Not chosen yet: the plan stays as it was. */
  rider?: RiderStyle & { setOn: string };
  events: TrainingEvent[];
  /** Rider's swaps (easier, shorter...) by date, applied only if they validate. */
  swaps: Record<string, PlannedSessionInput>;
}

const KEY = "coach.settings.v1";

/** Settings saved before the routine had kinds were heavy-legs gym days. */
export function normalisePattern(g: Partial<TrainingPattern> & { time: "morning" | "evening" }): TrainingPattern {
  return { kind: "strength", legLoad: "heavy", ...g };
}

export function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function defaults(): Settings {
  return {
    // Starting points for a new rider; Today asks them to confirm.
    ftp: 200,
    weightKg: 75,
    maxHr: 179,
    sound: true,
    week: [75, 90, 90, 90, 60, 240, 180],
    gym: [],
    plan: { goal: "ftp", hours: 11, start: weekStart(todayLocal()) },
    events: [],
    swaps: {},
    dayMinutes: {},
    done: {},
    untrackedHours: 0,
  };
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as Partial<Settings>;
      return { ...defaults(), ...saved, gym: (saved.gym ?? []).map(normalisePattern) };
    }
  } catch {
    // Private mode or blocked storage: run with defaults.
  }
  return defaults();
}

export interface Derived {
  today: string;
  skeleton: SkeletonWeek[];
  ctx: ValidationContext;
  horizon: { date: string; state: "committed" | "draft"; sessions: PlannedSessionInput[] }[];
  fails: string[];
  currentWeek?: SkeletonWeek;
  /** True when the plan shown is the server's committed plan (the one on the Bolt). */
  fromServer: boolean;
  /** Readiness the server last saw, and the recovery cadence it set. */
  readiness?: ReadinessStatus | null;
}

type ServerPlan = NonNullable<Awaited<ReturnType<typeof loadPlanned>>>;

function derive(s: Settings, server: ServerPlan, readiness: ReadinessStatus | null, healthFlags: HealthFlag[]): Derived {
  const today = todayLocal();
  let skeleton: SkeletonWeek[];
  // The same cadence as the server: the readiness the last plan run saw sets when the unload falls.
  // (The server's saved decisions, applied as they are; the app doesn't make new ones.)
  const prior = readiness?.cadence ?? null;
  const run = readiness?.loadingRun ? { loadingRun: readiness.loadingRun } : {};
  try {
    skeleton = plannedSkeleton({ goal: s.plan.goal, start: s.plan.start, hours: s.plan.hours, ...run, ...(s.plan.eventDate ? { eventDate: s.plan.eventDate } : {}) }, addDays(today, 28), today, undefined, prior).skeleton;
  } catch {
    skeleton = plannedSkeleton({ goal: s.plan.goal, start: today, hours: s.plan.hours, ...run }, addDays(today, 28), today, undefined, prior).skeleton;
  }
  const span = range(skeleton[0]!.start, skeleton.length * 7 + 14);
  const availability = Object.fromEntries(span.map((d) => [d, s.dayMinutes[d] ?? s.week[(new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 0]));
  const gymDays = expandPatterns(s.gym, span);
  skeleton = fitToAvailability(skeleton, availability);
  // The rider's type shapes the weeks, with the hours the server worked out from their riding. Until
  // the server has re-planned for a type just chosen, the weeks stay as they were.
  if (s.rider && readiness?.hours && readiness.style === `${s.rider.type}/${s.rider.approach}`) skeleton = shapeWeeks(skeleton, s.rider, readiness.hours);
  const ctx: ValidationContext = { today, skeleton, availability, gymDays, events: s.events, healthFlags, history: [], ctl: 60, atl: 60, indoorDays: (s.indoorDays ?? []).filter((d) => d >= today) };

  const base = planHorizon({ today, goal: s.plan.goal, skeleton, ctx });
  // While the rider is off, the server's plan is an empty one.
  if (server.length > 0 || activeFlag(healthFlags)) {
    const horizon = base.days.map((d) => ({ ...d, sessions: server.filter((x) => x.date === d.date).map((x) => ({ date: x.date, slot: x.slot, libraryId: x.libraryId, params: x.params, reason: x.reason })) }));
    const r = validate(horizon.flatMap((d) => d.sessions), ctx);
    return { today, skeleton, ctx, horizon, fails: r.findings.filter((f) => f.severity === "fail").map((f) => f.message), currentWeek: skeleton.find((w) => w.start === weekStart(today)), fromServer: true };
  }
  let sessions = base.days.flatMap((d) => d.sessions);
  // Apply the rider's swaps one at a time; keep each only if the whole plan still validates.
  for (const [date, swap] of Object.entries(s.swaps)) {
    if (date < today) continue;
    const trial = [...sessions.filter((x) => x.date !== date), ...(swap.libraryId === "rest" ? [] : [swap])];
    if (validate(trial, ctx).ok) sessions = trial;
  }
  const result = validate(sessions, ctx);
  const horizon = base.days.map((d) => ({ ...d, sessions: sessions.filter((x) => x.date === d.date) }));
  return {
    today,
    skeleton,
    ctx,
    horizon,
    fails: result.findings.filter((f) => f.severity === "fail").map((f) => f.message),
    currentWeek: skeleton.find((w) => w.start === weekStart(today)),
    fromServer: false,
  };
}

export type AuthState = "checking" | "signed_out" | "signed_in" | "local";

export function useApp() {
  const [settings, setSettings] = useState<Settings>(load);
  const [auth, setAuth] = useState<AuthState>(supabase ? "checking" : "local");
  const [syncError, setSyncError] = useState<string | null>(null);
  const saved = useRef<Settings | null>(null);
  const refreshPlanRef = useRef<() => void>(() => undefined);
  const loaded = useRef(false);
  const [account, setAccount] = useState<Account | null>(null);
  // Signed in, but not set up yet: the app shows the welcome steps and saves nothing until they're done.
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(settings));
    } catch {
      // ignore
    }
  }, [settings]);

  // Sign-in and first load from Supabase.
  useEffect(() => {
    if (!supabase) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const start = async () => {
      const session = await currentSession();
      if (cancelled) return;
      if (!session) return setAuth("signed_out");
      try {
        const [remote, who] = await Promise.all([loadSettings(load()), loadAccount()]);
        if (cancelled) return;
        setAccount(who);
        if (!remote) {
          setSyncError(null);
          setSettings(defaults());
          setNeedsSetup(true);
          return setAuth("signed_in");
        }
        setSettings(remote);
        saved.current = remote;
        loaded.current = true;
        setSyncError(null);
        setAuth("signed_in");
      } catch (e) {
        if (cancelled) return;
        // Nothing is saved until the account has loaded, so keep trying rather than drop changes.
        setSyncError(e instanceof Error ? e.message : "Couldn't reach the server");
        setAuth("signed_in");
        clearTimeout(retry);
        retry = setTimeout(() => void start(), 10_000);
      }
    };
    void start();
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_IN" && !loaded.current) void start();
      if (event === "SIGNED_OUT") {
        // Leave nothing of this account behind for whoever signs in next.
        clearTimeout(retry);
        loaded.current = false;
        saved.current = null;
        setAccount(null);
        setNeedsSetup(false);
        setSettings(defaults());
        setServer([]);
        setFlags([]);
        setReadiness(null);
        setLevels(DEFAULT_LEVELS);
        setLevelsReady(false);
        try {
          for (const k of ["coach.review.seen", "coach.email"]) localStorage.removeItem(k);
        } catch {
          // ignore
        }
        setAuth("signed_out");
      }
    });
    return () => {
      cancelled = true;
      clearTimeout(retry);
      data.subscription.unsubscribe();
    };
  }, []);

  // Save changes to Supabase shortly after they happen.
  useEffect(() => {
    if (auth !== "signed_in" || !loaded.current) return;
    const t = setTimeout(async () => {
      const prev = saved.current;
      const err = await saveSettings(settings, prev);
      setSyncError(err);
      if (err) return;
      saved.current = settings;
      // Plan-shaping changes re-plan the fortnight on the server straight away.
      // Compare values, not object layout (key order differs between the server and this device).
      const stable = (v: unknown): string => (v && typeof v === "object" ? (Array.isArray(v) ? `[${v.map(stable).join(",")}]` : `{${Object.keys(v).sort().map((k) => `${k}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`) : JSON.stringify(v ?? null));
      const changed = (k: keyof Settings) => stable(prev?.[k]) !== stable(settings[k]);
      // Only changes to the plan's shape re-plan it. An FTP change re-sends the week with new
      // watts; "riding not on Intervals.icu" only changes the history, which the 8 pm update reads.
      if (prev && (changed("plan") || changed("week") || changed("gym") || changed("events") || changed("birthYear") || prev.rider?.type !== settings.rider?.type || prev.rider?.approach !== settings.rider?.approach)) {
        try {
          // Days in the next three whose usual time changed are re-designed, not held steady.
          const dow = (d: string) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
          const soon = range(todayLocal(), 3).filter((d) => settings.dayMinutes[d] === undefined && prev.week[dow(d)] !== settings.week[dow(d)]);
          // A new goal, block or race is worth designing afresh; time and gym changes go by rule.
          const design = changed("events") || prev.plan.goal !== settings.plan.goal || prev.plan.start !== settings.plan.start || prev.plan.eventDate !== settings.plan.eventDate;
          await requestReplan(soon, design);
          watchPlanRef.current();
        } catch {
          // The evening update will pick the change up.
        }
      } else if (prev && changed("ftp")) {
        void syncFtp().catch(() => undefined);
      }
    }, 1500);
    return () => clearTimeout(t);
  }, [settings, auth]);
  const [server, setServer] = useState<ServerPlan>([]);
  const [flags, setFlags] = useState<HealthFlag[]>([]);
  const [readiness, setReadiness] = useState<ReadinessStatus | null>(null);
  const [levels, setLevels] = useState<Levels>(DEFAULT_LEVELS);
  // Whether `levels` are the rider's own yet (not the placeholder defaults): difficulty calls wait for them.
  const [levelsReady, setLevelsReady] = useState(false);
  const refreshPlan = useCallback(() => {
    if (auth !== "signed_in" || needsSetup) return;
    void loadPlanned(todayLocal(), addDays(todayLocal(), 13)).then((p) => p && setServer(p));
    void loadLevels().then((l) => { if (l) { setLevels(l); setLevelsReady(true); } });
    void readinessStatus().then(setReadiness).catch(() => undefined);
    void loadHealthFlags().then(setFlags).catch(() => undefined);
  }, [auth, needsSetup]);
  refreshPlanRef.current = refreshPlan;
  /** Everything again from the server, settings included (a return to training moves the block). */
  const reload = useCallback(async () => {
    if (auth !== "signed_in") return;
    const remote = await loadSettings(load()).catch(() => null);
    if (remote) {
      saved.current = remote;
      setSettings(remote);
    }
    const [f, p] = await Promise.all([loadHealthFlags(), loadPlanned(todayLocal(), addDays(todayLocal(), 13))]);
    setFlags(f);
    if (p) setServer(p);
    refreshPlan();
  }, [auth, refreshPlan]);
  // After a re-plan request: poll the server until no re-plan is queued or running (so it stops
  // even when nothing moved, or the job failed), then load the plan. Gives up after three minutes.
  const [replanning, setReplanning] = useState(false);
  const watching = useRef(0);
  const watchPlan = useCallback(() => {
    if (auth !== "signed_in") return;
    setReplanning(true);
    const run = ++watching.current; // a newer request takes over the polling
    let n = 0;
    const tick = async () => {
      if (run !== watching.current) return;
      const [busy, plan] = await Promise.all([planStatus().then((r) => r.busy).catch(() => true), loadPlanned(todayLocal(), addDays(todayLocal(), 13))]);
      if (run !== watching.current) return;
      if (plan) setServer(plan); // show changes as they land
      if (!busy || ++n >= 60) { setReplanning(false); refreshPlanRef.current(); } // the week's hours too
      else setTimeout(tick, 3000);
    };
    setTimeout(tick, 2000);
  }, [auth]);
  const watchPlanRef = useRef(watchPlan);
  watchPlanRef.current = watchPlan;
  useEffect(() => {
    if (auth !== "signed_in") return;
    refreshPlan();
    window.addEventListener("focus", refreshPlan);
    return () => window.removeEventListener("focus", refreshPlan);
  }, [auth, refreshPlan]);
  const derived = useMemo(() => ({ ...derive(settings, server, readiness, flags), readiness }), [settings, server, readiness, flags]);
  /** The welcome steps are done: save the rider's settings and have the server build the first plan. */
  const finishSetup = useCallback(async (s: Settings): Promise<string | null> => {
    const err = await saveSettings(s, null);
    if (err) return err;
    const r = await accountCall({ action: "ready" }).catch((e: Error) => ({ ok: false as const, message: e.message }));
    if (!r.ok) return r.message ?? "Couldn't start your plan. Try again.";
    saved.current = s;
    loaded.current = true;
    setSettings(s);
    setAccount(await loadAccount().catch(() => null));
    return null;
  }, []);
  const words = DEVICE_WORDS[account?.device ?? "wahoo"];
  /** Coach chat and AI-written ride comments: always the owner's; a guest's with their own key, or if the owner switches it on. */
  const hasAi = !account || account.isOwner || account.ownClaude || account.aiCapGbp > 0;
  const update = useCallback((f: (s: Settings) => Settings) => setSettings((s) => f(s)), []);

  /** Swap a day's ride (or make it rest). Validated locally first; on the live plan it goes through the server's commit path. */
  const trySwap = useCallback(
    async (date: string, libraryId: string | null, params: Record<string, number> = {}): Promise<{ error: string | null; note?: string }> => {
      const existing = derived.horizon.find((d) => d.date === date)?.sessions[0];
      const others = derived.horizon.flatMap((d) => d.sessions).filter((x) => x.date !== date);
      const trial = libraryId ? [...others, { date, slot: existing?.slot ?? ("morning" as const), libraryId, params }] : others;
      const r = validate(trial, derived.ctx);
      if (!r.ok) return { error: r.findings.find((f) => f.severity === "fail")?.message ?? "That change breaks a training rule." };
      if (derived.fromServer) {
        try {
          const res = await swapRide(date, libraryId, params);
          if (!res.ok) return { error: res.message ?? "The server refused that change." };
          refreshPlan();
          if (res.rebalancing) watchPlan(); // finished in the background
          const note = res.rebalanced?.length ? `Rest of the week rebalanced: ${res.rebalanced.join("; ")}.` : res.rebalanced ? "The rest of the week still fits, so nothing else changed." : "Rebalancing the rest of the week; it'll appear here shortly.";
          return { error: null, note };
        } catch (e) {
          return { error: e instanceof Error ? e.message : "Couldn't reach the server." };
        }
      }
      update((s) => ({ ...s, swaps: { ...s.swaps, [date]: { date, slot: existing?.slot ?? "morning", libraryId: libraryId ?? "rest", params } } }));
      return { error: null };
    },
    [derived, update, refreshPlan, watchPlan],
  );

  /** Edit day: save the day's time, then set its workout (the rest of the week rebalances). */
  const editDay = useCallback(
    async (date: string, minutes: number | null, libraryId: string | null, params: Record<string, number>, indoor?: boolean): Promise<{ error: string | null; note?: string }> => {
      const signedIn = auth === "signed_in"; // on this device only, there's no account to save to
      const err = signedIn ? await setDayMinutes(date, minutes) : null;
      if (err) return { error: err };
      // The time is saved: show it now, whatever happens to the indoor setting next.
      update((s) => {
        const dayMinutes = { ...s.dayMinutes };
        if (minutes === null) delete dayMinutes[date];
        else dayMinutes[date] = minutes;
        return { ...s, dayMinutes };
      });
      const wasIndoor = (settings.indoorDays ?? []).includes(date);
      const movedIndoors = indoor !== undefined && indoor !== wasIndoor;
      if (movedIndoors) {
        const e = signedIn ? await setIndoorDay(date, indoor) : null;
        if (e) return { error: e };
        update((s) => {
          const rest = (s.indoorDays ?? []).filter((d) => d !== date);
          return { ...s, indoorDays: indoor ? [...rest, date] : rest };
        });
      }
      const cur = derived.horizon.find((d) => d.date === date)?.sessions[0];
      if ((cur?.libraryId ?? null) === libraryId && sameParams(cur?.params, params)) {
        // Only the time (or indoors/outdoors) changed: the day and the rest of its week are
        // re-planned; a move indoors re-sends the workout to the trainer.
        const before = derived.ctx.availability[date];
        const after = minutes ?? settings.week[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7] ?? 0;
        if (derived.fromServer && (before !== after || movedIndoors)) {
          try {
            await requestReplan([date]);
            watchPlan();
            const what = movedIndoors && before === after ? (indoor ? "Moving this day indoors: the workout is re-checked and sent to the trainer as a virtual ride" : "Back outdoors: the workout is re-checked and sent to the " + words.unit) : "Re-planning this day and the rest of the week to the new time";
            return { error: null, note: `${what}; it'll appear here shortly.` };
          } catch (e) {
            return { error: e instanceof Error ? e.message : "Couldn't reach the server." };
          }
        }
        return { error: null };
      }
      const others = derived.horizon.flatMap((d) => d.sessions).filter((x) => x.date !== date);
      const ctx = { ...derived.ctx, availability: { ...derived.ctx.availability, [date]: minutes ?? derived.ctx.availability[date] ?? 0 } };
      const trial = libraryId ? [...others, { date, slot: cur?.slot ?? ("morning" as const), libraryId, params }] : others;
      // The server judges against the real history; this phone only knows the plan, so it only
      // checks when it is working on its own.
      if (!derived.fromServer) {
        const r = validate(trial, ctx);
        if (!r.ok) return { error: r.findings.find((f) => f.severity === "fail")?.message ?? "That breaks a training rule." };
      }
      if (derived.fromServer) {
        try {
          const res = await swapRide(date, libraryId, params);
          if (!res.ok) return { error: res.message ?? "The server refused that change." };
          refreshPlan();
          if (res.rebalancing) watchPlan();
          return { error: null, note: res.rebalanced?.length ? `Rest of the week rebalanced: ${res.rebalanced.join("; ")}.` : res.rebalanced ? "The rest of the week still fits." : "Rebalancing the rest of the week." };
        } catch (e) {
          return { error: e instanceof Error ? e.message : "Couldn't reach the server." };
        }
      }
      update((s) => ({ ...s, swaps: { ...s.swaps, [date]: { date, slot: cur?.slot ?? "morning", libraryId: libraryId ?? "rest", params } } }));
      return { error: null };
    },
    [derived, update, refreshPlan, watchPlan, settings, auth, words],
  );

  /** "I did something else": record what was ridden; the server rebalances the next days. */
  const reportRide = useCallback(
    async (date: string, kind: string, minutes: number, rpe: number): Promise<{ error: string | null; note?: string }> => {
      if (!derived.fromServer) return { error: null, note: "Saved on this device." };
      try {
        const res = await reportRideApi(date, kind, minutes, rpe);
        if (!res.ok) return { error: res.message ?? "Couldn't save that." };
        refreshPlan();
        if (res.rebalancing) watchPlan();
        return { error: null, note: res.rebalanced?.length ? `Next days adjusted: ${res.rebalanced.join("; ")}.` : res.rebalanced ? "The next days still fit." : "Adjusting the next days." };
      } catch (e) {
        return { error: e instanceof Error ? e.message : "Couldn't reach the server." };
      }
    },
    [derived, refreshPlan, watchPlan],
  );

  /** The morning check-in: readiness worked out again; a changed state re-plans (watched). */
  const checkIn = useCallback(async (values: Partial<Record<CheckinField, number>>): Promise<string | null> => {
    try {
      const res = await submitCheckin(values);
      void readinessStatus().then(setReadiness).catch(() => undefined);
      if (res.replanning) watchPlan();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Couldn't reach the server.";
    }
  }, [watchPlan]);
  return { account, setAccount, words, hasAi, needsSetup, setNeedsSetup, finishSetup, settings, update, derived, trySwap, editDay, reportRide, levels, levelsReady, auth, setAuth, syncError, refreshPlan, reload, replanning, watchPlan, checkIn };
}

export type App = ReturnType<typeof useApp>;

export function sessionName(s?: PlannedSessionInput): string {
  return s ? (LIBRARY_BY_ID[s.libraryId] ? sessionTitle(s.libraryId, s.params) : s.libraryId) : "Rest day";
}

export function dayLabel(d: string, today: string): string {
  if (d === today) return "Today";
  if (d === addDays(today, 1)) return "Tomorrow";
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}
