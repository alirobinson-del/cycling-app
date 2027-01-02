// Supabase connection: sign-in and saving the rider's settings (spec 5). RLS limits every
// query to the signed-in rider. Planned sessions are read-only here: the server writes them.

import { type HealthFlag, clampParams, isApproach, isRiderType } from "@coach/core";
import { createClient, type Session, type SupabaseClient } from "@supabase/supabase-js";
import type { Settings } from "./state";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const supabase: SupabaseClient | null = url && key ? createClient(url, key, {
      // Implicit flow: the set-password link is requested in the home-screen app but opens in Safari,
      // which has separate storage, so a PKCE verifier would be missing there.
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "implicit" },
    }) : null;

export async function currentSession(): Promise<Session | null> {
  if (!supabase) return null;
  try {
    const { data } = await supabase.auth.getSession();
    return data.session;
  } catch {
    return null;
  }
}

/** True when running as the installed home-screen app (its storage is separate from Safari's). */
export function isInstalledApp(): boolean {
  return window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export async function signInWithPassword(email: string, password: string): Promise<string | null> {
  if (!supabase) return "Sign-in isn't configured in this build.";
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return null;
  return /invalid/i.test(error.message) ? "That email and password don't match. If you haven't set a password yet, use the link below." : error.message;
}

/** Email a one-time link that opens Safari on the "Set your password" page. */
export async function sendSetupLink(email: string): Promise<string | null> {
  if (!supabase) return "Sign-in isn't configured in this build.";
  const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: `${location.origin}/?setup=1`, shouldCreateUser: false } });
  if (!error) return null;
  if (/not allowed|signups/i.test(error.message)) return "That email isn't registered for this app.";
  if (/rate|seconds/i.test(error.message)) return "Too many emails just now. Wait a few minutes and try again.";
  return error.message;
}

export async function setPassword(password: string): Promise<string | null> {
  if (!supabase) return "Sign-in isn't configured in this build.";
  const { error } = await supabase.auth.updateUser({ password });
  return error ? error.message : null;
}

export async function signOut() {
  await supabase?.auth.signOut();
}

/** Load saved settings. Returns null when nothing is saved yet (first sign-in). */
export async function loadSettings(base: Settings): Promise<Settings | null> {
  if (!supabase) return null;
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  const [profile, avail, gym, events, blocks, overrides, marks, indoor] = await Promise.all([
    supabase.from("profile").select("*").maybeSingle(),
    supabase.from("availability_template").select("*").order("weekday"),
    supabase.from("gym_days").select("*"),
    supabase.from("events").select("*").order("date"),
    supabase.from("blocks").select("*, goals(*)").eq("status", "active").order("start_date", { ascending: false }).limit(1),
    supabase.from("availability_overrides").select("date, max_minutes").gte("date", since),
    supabase.from("ride_marks").select("date, rpe, marked_at").gte("date", new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10)),
    supabase.from("indoor_days").select("date").gte("date", since),
  ]);
  // A failed read must never look like a new account: that would save this device's settings over the rider's own.
  const failed = [profile, avail, gym, events, blocks, overrides, marks, indoor].find((r) => r.error);
  if (failed?.error) throw new Error(failed.error.message);
  if (!profile.data) return null;
  const week = [...base.week];
  for (const a of avail.data ?? []) week[a.weekday] = a.max_minutes;
  const block = blocks.data?.[0];
  const device = { ...base };
  delete device.rider; // only the account says which type was chosen
  return {
    ...device,
    ftp: profile.data.ftp_w,
    weightKg: Number(profile.data.weight_kg),
    maxHr: profile.data.max_hr ?? base.maxHr,
    ...(profile.data.birth_year ? { birthYear: profile.data.birth_year } : {}),
    sound: profile.data.sound_on,
    untrackedHours: Number(profile.data.untracked_hours ?? 0),
    ...(profile.data.untracked_until ? { untrackedUntil: profile.data.untracked_until } : {}),
    ...(isRiderType(profile.data.rider_type) ? { rider: { type: profile.data.rider_type, approach: isApproach(profile.data.approach) ? profile.data.approach : "balanced", setOn: String(profile.data.rider_type_set_on ?? "") } } : {}),
    week,
    dayMinutes: Object.fromEntries((overrides.data ?? []).map((o) => [o.date, o.max_minutes])),
    indoorDays: (indoor.data ?? []).map((r) => String(r.date)),
    done: { ...base.done, ...Object.fromEntries((marks.data ?? []).map((m) => [m.date, { rpe: m.rpe ?? 0, at: m.marked_at }])) },
    weightConfirmed: Boolean(profile.data.weight_confirmed_at),
    gym: (gym.data ?? []).map((g) => ({
      ...(g.weekday !== null ? { weekday: g.weekday } : {}),
      ...(g.date ? { date: g.date } : {}),
      kind: g.kind ?? "strength",
      legLoad: g.leg_load ?? (g.type === "heavy_legs" ? "heavy" : "light"),
      time: g.time,
      ...(g.minutes ? { minutes: g.minutes } : {}),
      ...(g.label ? { label: g.label } : {}),
      ...(g.valid_from ? { from: g.valid_from } : {}),
      ...(g.valid_until ? { until: g.valid_until } : {}),
    })),
    events: (events.data ?? []).map((e) => ({ date: e.date, kind: e.kind, name: e.name, priority: e.priority, expectedMinutes: e.expected_minutes, expectedTss: e.expected_tss })),
    plan: block
      ? { goal: block.goals.kind, hours: Number(block.hours), start: block.start_date, ...(block.goals.target_date ? { eventDate: block.goals.target_date } : {}) }
      : base.plan,
  };
}

/** Save settings. Each table is replaced for this rider; RLS scopes every statement. */
export async function saveSettings(s: Settings, prev: Settings | null): Promise<string | null> {
  if (!supabase) return null;
  const { data: u } = await supabase.auth.getUser();
  const uid = u.user?.id;
  if (!uid) return "Not signed in";
  const fail = (e: { message: string } | null) => (e ? e.message : null);
  let err = fail((await supabase.from("profile").upsert({ user_id: uid, ftp_w: s.ftp, weight_kg: s.weightKg, max_hr: s.maxHr, birth_year: s.birthYear ?? null, sound_on: s.sound, untracked_hours: s.untrackedHours || null, untracked_until: s.untrackedHours ? (s.untrackedUntil ?? null) : null, ...(s.rider ? { rider_type: s.rider.type, approach: s.rider.approach, rider_type_set_on: s.rider.setOn || null } : {}), ...(s.weightConfirmed ? { weight_confirmed_at: new Date().toISOString() } : {}), updated_at: new Date().toISOString() })).error);
  if (err) return err;
  if (!prev || JSON.stringify(prev.week) !== JSON.stringify(s.week)) {
    err = fail((await supabase.from("availability_template").upsert(s.week.map((m, weekday) => ({ user_id: uid, weekday, max_minutes: m })))).error);
    if (err) return err;
  }
  if (!prev || JSON.stringify(prev.done) !== JSON.stringify(s.done)) {
    const rows = Object.entries(s.done).map(([date, m]) => ({ user_id: uid, date, rpe: m.rpe || null, marked_at: m.at }));
    if (rows.length) err = fail((await supabase.from("ride_marks").upsert(rows, { onConflict: "user_id,date", ignoreDuplicates: false })).error);
    if (err) return err;
    // Only marks the rider undid: older ones drop off this device's list but stay on the account.
    const recent = new Date(Date.now() - 13 * 86_400_000).toISOString().slice(0, 10);
    const gone = Object.keys(prev?.done ?? {}).filter((d) => d >= recent && !(d in s.done));
    if (gone.length) err = fail((await supabase.from("ride_marks").delete().in("date", gone)).error);
    if (err) return err;
  }
  if (!prev || JSON.stringify(prev.dayMinutes) !== JSON.stringify(s.dayMinutes)) {
    const rows = Object.entries(s.dayMinutes).map(([date, m]) => ({ user_id: uid, date, max_minutes: m }));
    if (rows.length) err = fail((await supabase.from("availability_overrides").upsert(rows)).error);
    if (err) return err;
    const gone = Object.keys(prev?.dayMinutes ?? {}).filter((d) => !(d in s.dayMinutes));
    if (gone.length) err = fail((await supabase.from("availability_overrides").delete().in("date", gone)).error);
    if (err) return err;
  }
  if (!prev || JSON.stringify(prev.gym) !== JSON.stringify(s.gym)) {
    err = fail((await supabase.from("gym_days").delete().eq("user_id", uid)).error);
    if (err) return err;
    if (s.gym.length) {
      err = fail((await supabase.from("gym_days").insert(s.gym.map((g) => ({
        user_id: uid,
        weekday: g.date ? null : g.weekday ?? 0,
        date: g.date ?? null,
        type: g.kind === "strength" ? (g.legLoad === "light" ? "upper_body" : "heavy_legs") : "other",
        kind: g.kind,
        leg_load: g.legLoad,
        time: g.time,
        minutes: g.minutes ?? null,
        label: g.label ?? null,
        valid_from: g.from ?? null,
        valid_until: g.until ?? null,
      })))).error);
    }
    if (err) return err;
  }
  if (!prev || JSON.stringify(prev.events) !== JSON.stringify(s.events)) {
    await supabase.from("events").delete().gte("date", "1900-01-01");
    if (s.events.length)
      err = fail((await supabase.from("events").insert(s.events.map((e) => ({ user_id: uid, date: e.date, kind: e.kind, name: e.name, priority: e.priority, expected_minutes: e.expectedMinutes, expected_tss: e.expectedTss })))).error);
    if (err) return err;
  }
  if (!prev || JSON.stringify(prev.plan) !== JSON.stringify(s.plan)) {
    await supabase.from("blocks").update({ status: "abandoned" }).eq("status", "active");
    const g = await supabase.from("goals").insert({ user_id: uid, kind: s.plan.goal, target_date: s.plan.eventDate ?? null }).select("id").single();
    if (g.error) return g.error.message;
    err = fail((await supabase.from("blocks").insert({ user_id: uid, goal_id: g.data.id, start_date: s.plan.start, weeks: 12, hours: s.plan.hours })).error);
    if (err) return err;
  }
  return null;
}

/** The plan the server committed (what goes to the Bolt). Empty until the server has run. */
export async function loadPlanned(from: string, to: string): Promise<{ date: string; slot: "morning" | "evening" | "commute"; libraryId: string; params: Record<string, number>; reason: string; horizonState: "committed" | "draft" }[] | null> {
  // null = couldn't load (offline, error): callers keep what they have rather than show an empty plan.
  if (!supabase) return [];
  const { data, error } = await supabase.from("planned_sessions").select("date, slot, library_id, params, reason, horizon_state, status").gte("date", from).lte("date", to).order("date");
  if (error || !data) return null;
  return data.filter((r) => r.status !== "swapped").map((r) => ({ date: r.date, slot: r.slot, libraryId: r.library_id, params: clampParams(r.library_id, r.params ?? {}), reason: r.reason, horizonState: r.horizon_state }));
}

export interface RideRow {
  id: string;
  date: string;
  minutes: number;
  tss: number | null;
  isCommute: boolean;
  facts: import("@coach/core").RideFacts & { plannedExternalId?: string | null } | null;
  /** Library id of the planned session this ride matched, if any. */
  libraryId: string | null;
  verdict: { summary: string; insight: string; nextTime: string; source: string } | null;
  rpe: number | null;
}

/** Recent rides with their analysis, verdict and effort rating (RLS: this rider only). */
export async function loadRides(limit = 20): Promise<RideRow[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("activities")
    .select("intervals_id, start_utc, duration_s, tss, is_commute, activity_analysis(facts, planned_sessions(library_id)), debriefs(verdict), rpe(value)")
    .order("start_utc", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  const one = <T,>(x: T | T[] | null | undefined): T | null => (Array.isArray(x) ? (x[0] ?? null) : (x ?? null));
  return data.map((a) => ({
    id: a.intervals_id,
    date: String(a.start_utc).slice(0, 10),
    minutes: Math.round(a.duration_s / 60),
    tss: a.tss,
    isCommute: a.is_commute,
    ...(() => {
      type An = { facts: RideRow["facts"]; planned_sessions: { library_id: string } | { library_id: string }[] | null };
      const an = one(a.activity_analysis as An | An[] | null);
      return { facts: an?.facts ?? null, libraryId: one(an?.planned_sessions)?.library_id ?? null };
    })(),
    verdict: (one(a.debriefs as { verdict: RideRow["verdict"] } | { verdict: RideRow["verdict"] }[] | null)?.verdict ?? null),
    rpe: one(a.rpe as { value: number } | { value: number }[] | null)?.value ?? null,
  }));
}

export async function saveRpe(activityId: string, value: number): Promise<string | null> {
  if (!supabase) return null;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return "Not signed in";
  const { error } = await supabase.from("rpe").upsert({ activity_id: activityId, user_id: u.user.id, value });
  return error ? error.message : null;
}

export type HealthKind = HealthFlag["kind"];

/** Active flags, and those cleared recently enough for a graded return to still be running. */
export async function loadHealthFlags(): Promise<HealthFlag[]> {
  if (!supabase) return [];
  const since = new Date(Date.now() - 35 * 86_400_000).toISOString().slice(0, 10);
  const { data } = await supabase.from("health_flags").select("kind, started_at, cleared_at, ramp_from").or(`cleared_at.is.null,cleared_at.gte.${since}`);
  return (data ?? []).map((f) => ({ kind: f.kind as HealthKind, startedAt: f.started_at as string, ...(f.cleared_at ? { clearedAt: f.cleared_at as string } : {}), ...(f.ramp_from ? { rampFrom: f.ramp_from as string } : {}) }));
}

export async function flagHealth(kind: HealthKind, date: string): Promise<string | null> {
  if (!supabase) return "Sign in first.";
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return "Not signed in";
  const { error } = await supabase.from("health_flags").insert({ user_id: u.user.id, kind, started_at: date });
  return error ? error.message : null;
}

/** The latest move ahead that can still be undone (the server checks again). */
export async function latestMove(): Promise<{ label: string; madeOn: string } | null> {
  if (!supabase) return null;
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString().slice(0, 10);
  const { data } = await supabase.from("plan_moves").select("label, made_on").is("undone_at", null).gte("made_on", since).order("id", { ascending: false }).limit(1);
  return data?.[0] ? { label: data[0].label as string, madeOn: data[0].made_on as string } : null;
}

/** The latest automatic plan change in the last two days (rebalance after a swap, missed session...). */
export async function latestAutoChange(): Promise<{ reason: string; rule: string; at: string } | null> {
  if (!supabase) return null;
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const { data } = await supabase.from("plan_changes").select("reason, rule, created_at").eq("approved_by", "auto_rule").gte("created_at", since).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return data ? { reason: data.reason as string, rule: data.rule as string, at: data.created_at as string } : null;
}

/** The rider's progression levels, eased off after a break (same rule as the server). */
export async function loadLevels(): Promise<import("@coach/core").Levels | null> {
  if (!supabase) return null;
  const [{ data }, log] = await Promise.all([supabase.from("progression").select("levels").maybeSingle(), supabase.from("progression_log").select("system, date").order("date", { ascending: false }).limit(200)]);
  const { decayLevels, startLevels } = await import("@coach/core");
  const type = data ? null : (await supabase.from("profile").select("rider_type").maybeSingle()).data?.rider_type;
  const levels = { ...startLevels(isRiderType(type) ? type : null), ...((data?.levels as Partial<import("@coach/core").Levels>) ?? {}) };
  const last: Record<string, string> = {};
  for (const x of log.data ?? []) last[x.system as string] ??= x.date as string;
  const d = new Date();
  return decayLevels(levels, last, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
}

/** Time available on one date (null = back to the usual), saved straight away so the server's
 * checks see it before the day's workout is changed. */
export async function setDayMinutes(date: string, minutes: number | null): Promise<string | null> {
  if (!supabase) return null;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return "Not signed in";
  const r = minutes === null ? await supabase.from("availability_overrides").delete().eq("date", date) : await supabase.from("availability_overrides").upsert({ user_id: u.user.id, date, max_minutes: minutes });
  return r.error ? r.error.message : null;
}

/** Ride a date indoors on the trainer (or back outdoors), saved straight away like the day's time. */
export async function setIndoorDay(date: string, indoor: boolean): Promise<string | null> {
  if (!supabase) return null;
  const { data: u } = await supabase.auth.getUser();
  if (!u.user) return "Not signed in";
  const r = indoor ? await supabase.from("indoor_days").upsert({ user_id: u.user.id, date }) : await supabase.from("indoor_days").delete().eq("date", date);
  return r.error ? r.error.message : null;
}

/** Gym sessions, runs and swims Intervals.icu synced in the last few days, for RPE and leg tags. */
export interface CrossRow { id: string; date: string; sport: string; minutes: number; rpe: number | null; legLoad: "heavy" | "moderate" | "light" | null }
export async function loadCrossTraining(since: string): Promise<CrossRow[]> {
  if (!supabase) return [];
  const r = await supabase.from("cross_training").select("intervals_id, date, sport, minutes, rpe, leg_load").gte("date", since).order("date", { ascending: false });
  return (r.data ?? []).map((c) => ({ id: c.intervals_id, date: c.date, sport: c.sport, minutes: c.minutes, rpe: c.rpe, legLoad: c.leg_load }));
}
export async function saveCrossTraining(id: string, patch: { rpe?: number; legLoad?: "heavy" | "moderate" | "light" }): Promise<string | null> {
  if (!supabase) return "Not connected";
  const { error } = await supabase.from("cross_training").update({ ...(patch.rpe ? { rpe: patch.rpe } : {}), ...(patch.legLoad ? { leg_load: patch.legLoad } : {}) }).eq("intervals_id", id);
  return error?.message ?? null;
}
