// coach-chat Edge Function logic: authenticates the rider, runs a chat turn or accepts/keeps a
// proposal, and stores the conversation. Chat history is kept verbatim (tool turns included).

import { addDays, buildSession, calibrate, DEVICE_WORDS, cleanOutcome, type Difficulty, type System, describeWorkout, LIBRARY_BY_ID, REPORTED_KINDS, type ReportedKind, type ReturnAnswer, reportedSession, rideMenu, weekStart } from "@coach/core";
import { createClient } from "@supabase/supabase-js";
import { AnthropicChatLlm, AnthropicPlannerLlm, costGbp, ownKeyProblem } from "./anthropic";
import { commitPlanChange } from "./commit";
import { acceptProposal, type ChatLlm, type ChatMessage, type CoachDeps, type CoachStore, coachTurn, planReturn, type Proposal, startReturn } from "./coach";
import { IntervalsClient } from "./intervals";
import { IntervalsWriter } from "./intervals-write";
import { type Deps, type RebalancePayload, rebalanceAfterSwap, REPORTED_REASON, riderSwap } from "./jobs";
import { webPushNotifier } from "./notify";
import { badges, streakWeeks, weekRecords } from "./progress";
import { loadRider, returnStart } from "./rider";
import { answerReturn, confirmMove, moveStore, planMove, returnCheck, undoMove } from "./advance";
import { ridingProfile } from "./ridertype";
import type { RiderDb } from "./rider-db";
import { claudeKey, openRider, spentThisMonth } from "./riders";
import { londonNow } from "./time";
import type { Env } from "./worker";

/** Spec 6 spend cap for chat. */
export const CHAT_LIMIT_GBP = 15;
export const CHAT_STOP_GBP = 18;
const HISTORY_MESSAGES = 30;

export class SupabaseCoachStore implements CoachStore {
  constructor(
    private readonly db: RiderDb,
    private readonly threadId: number | null,
  ) {}
  async saveProposal(p: Proposal) {
    const r = await this.db.from("proposals").insert({ thread_id: this.threadId, summary: p.summary, plan: p.plan, changed_dates: p.changedDates, expected_before: p.expectedBefore, status: p.status, kind: p.kind ?? "change" }).select("id").single();
    if (r.error) throw new Error(r.error.message);
    return r.data.id as number;
  }
  async getProposal(id: number): Promise<Proposal | null> {
    const r = await this.db.from("proposals").select("*").eq("id", id).maybeSingle();
    if (!r.data) return null;
    return { id: r.data.id, summary: r.data.summary, plan: r.data.plan, changedDates: r.data.changed_dates, expectedBefore: r.data.expected_before, status: r.data.status, kind: r.data.kind ?? "change" };
  }
  async setProposalStatus(id: number, status: Proposal["status"]) {
    await this.db.from("proposals").update({ status, decided_at: new Date().toISOString() }).eq("id", id);
  }
  async addHealthFlag(kind: string, note: string, date: string) {
    const r = await this.db.from("health_flags").insert({ kind, note, started_at: date });
    if (r.error) throw new Error(r.error.message);
  }
  async recentRides(days: number) {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const r = await this.db.from("activities").select("intervals_id, start_utc, duration_s, tss, is_commute, has_power, activity_analysis(execution_score, flags, facts)").gte("start_utc", since).order("start_utc", { ascending: false }).limit(40);
    return (r.data ?? []).map((a) => {
      const an = (Array.isArray(a.activity_analysis) ? a.activity_analysis[0] : a.activity_analysis) as { execution_score?: number; flags?: string[]; facts?: { reps?: { avgW: number; targetLowW: number; targetHighW: number; inRange: boolean }[]; bests?: Record<string, number> } } | null;
      return {
        date: String(a.start_utc).slice(0, 10),
        minutes: Math.round(a.duration_s / 60),
        load: a.tss,
        commute: a.is_commute,
        execution_score: an?.execution_score ?? null,
        reps: an?.facts?.reps?.map((x) => ({ avg_w: x.avgW, target: `${x.targetLowW}-${x.targetHighW} W`, in_range: x.inRange })) ?? [],
        bests_w: an?.facts?.bests ?? {},
        flags: an?.flags ?? [],
      };
    });
  }
}

/** Earlier turns as plain text: what the rider said and what the coach answered. Old tool results
 * (the bulk of a long chat, and out of date) are left out; the coach reads fresh data when needed. */
export function textHistory(rows: ChatMessage[], turns = 12): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of rows) {
    const text = typeof m.content === "string" ? m.content : m.role === "assistant" ? (m.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n").trim() : "";
    if (!text) continue;
    const last = out.at(-1);
    if (last && last.role === m.role) last.content = `${last.content as string}\n${text}`;
    else out.push({ role: m.role, content: text });
  }
  const kept = out.slice(-turns);
  // It must start with the rider and end with the coach (the new message follows).
  while (kept.length && kept[0]!.role !== "user") kept.shift();
  while (kept.length && kept.at(-1)!.role !== "assistant") kept.pop();
  return kept;
}

/** Card data for a proposal: what changes, date by date. */
export function proposalCard(p: Proposal, ftp: number) {
  const name = (id?: string, params?: Record<string, number>) => (id ? `${LIBRARY_BY_ID[id]?.name ?? id}: ${describeWorkout(buildSession(id, params ?? {}), ftp).headline}` : "Rest");
  return {
    id: p.id,
    kind: p.kind ?? "change",
    summary: p.summary,
    changes: p.changedDates.sort().map((date) => {
      const b = p.expectedBefore.find((s) => s.date === date && s.status !== "swapped");
      const a = p.plan.find((s) => s.date === date);
      return { date, before: name(b?.libraryId, b?.params), after: name(a?.libraryId, a?.params) };
    }),
  };
}

export async function handleCoach(req: Request, env: Env, llmOverride?: ChatLlm): Promise<Response> {
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: cors });
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "missing configuration" }, 500);

  const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer /, "");
  const { data: who } = await admin.auth.getUser(jwt);
  const userId = who.user?.id;
  const open = userId ? await openRider(admin, env.INTERVALS_API_KEY, userId) : null;
  if (!userId || !open) return json({ error: "not signed in" }, 401);
  if (!open.apiKey) return json({ error: "Connect Intervals.icu first." }, 409);
  const { account, db, store, apiKey } = open;
  const words = DEVICE_WORDS[account.device];
  const { data: prof } = await db.from("profile").select("weight_kg, ftp_w, rider_type, approach").maybeSingle();
  if (!prof) return json({ error: "Finish setting up first." }, 409);

  const body = (await req.json()) as { action: "message" | "accept" | "keep" | "swap" | "report" | "bolt-status" | "plan-status" | "readiness" | "checkin" | "resend" | "ftp" | "replan" | "progress" | "test-push" | "options" | "ftp-sync" | "return-preview" | "return" | "review" | "move-preview" | "move" | "move-undo" | "rider-type" | "return-check"; choice?: string; hours?: number; weeks?: number; stamp?: string; declared?: boolean; design?: boolean; suggestionId?: number; accept?: boolean; text?: string; proposalId?: number; date?: string; dates?: string[]; libraryId?: string | null; params?: Record<string, number>; kind?: ReportedKind; answer?: string; end?: string; minutes?: number; rpe?: number; checkin?: Record<string, number>; indoor?: boolean };
  const now = () => Date.now();
  const today = () => londonNow(now()).date;
  const intervals = new IntervalsClient({ apiKey });
  const claude = () => claudeKey(admin, account, store, env.ANTHROPIC_API_KEY, today());
  const planner = async () => { const key = await claude(); return key ? new AnthropicPlannerLlm({ apiKey: key }) : null; };

  // Latest thread, or a new one.
  let thread = (await db.from("chat_threads").select("id").order("id", { ascending: false }).limit(1).maybeSingle()).data?.id as number | undefined;
  if (!thread) {
    const t = await db.from("chat_threads").insert({}).select("id").single();
    if (t.error || !t.data) return json({ error: `Couldn't start a chat: ${t.error?.message ?? "no row"}` }, 500);
    thread = t.data.id as number;
  }

  let rider: Awaited<ReturnType<typeof loadRider>> | null = null;
  const deps: CoachDeps = {
    store,
    intervals,
    writer: new IntervalsWriter({ apiKey }),
    today,
    now,
    rider: async () => (rider ??= await loadRider(db, intervals, today())),
    coachStore: new SupabaseCoachStore(db, thread),
    weightKg: Number(prof?.weight_kg ?? 90),
    returning: {
      rider: () => loadRider(db, intervals, today(), { returning: true }),
      save: async () => {
        const t = today();
        const [block, flags] = await Promise.all([
          db.from("blocks").select("id, start_date, goals(target_date)").eq("status", "active").order("start_date", { ascending: false }).limit(1).maybeSingle(),
          db.from("health_flags").select("started_at, cleared_at").is("cleared_at", null),
        ]);
        const b = block.data as unknown as { id: number; start_date: string; goals: { target_date?: string | null } | null } | null;
        if (b) {
          const start = returnStart(b, flags.data ?? [], t);
          if (start !== b.start_date) {
            const u = await db.from("blocks").update({ start_date: start }).eq("id", b.id);
            if (u.error) throw new Error(u.error.message);
          }
        }
        const c = await db.from("health_flags").update({ cleared_at: t }).is("cleared_at", null);
        if (c.error) throw new Error(c.error.message);
        rider = null;
      },
    },
  };

  deps.moving = moveStore(db, today, (view) => loadRider(db, intervals, today(), { move: view }), () => { rider = null; });

  // "I'm further on than this" on Plan: see the new fortnight, then confirm it. No AI call.
  const move = { choice: String(body.choice ?? ""), hours: Number(body.hours ?? 0), weeks: Number(body.weeks ?? 0) };
  if (body.action === "move-preview") {
    const p = await planMove(deps, move);
    return json(p.ok ? { ok: true, preview: p.preview } : p);
  }
  if (body.action === "move") return json(await confirmMove(deps, { ...move, ...(body.stamp ? { stamp: body.stamp } : {}), declared: body.declared === true }));
  if (body.action === "move-undo") return json(await undoMove(deps));

  // After each week of a return: the question, then the one-tap answer. No AI call.
  if (body.action === "return-check") {
    if (!body.answer) return json({ due: await returnCheck(deps) });
    if (!["easy", "right", "tough", "hurt"].includes(body.answer)) return json({ ok: false, message: "Pick one of the four answers." });
    return json(await answerReturn(deps, body.answer as ReturnAnswer, String(body.end ?? "")));
  }
  // What the rider's own riding says about their type, to suggest one (the app saves their choice).
  if (body.action === "rider-type") return json(await ridingProfile(db, today()));

  // "I'm ready to ride" on Today or in Settings: the outline first, then the return itself. No AI call.
  if (body.action === "return-preview") {
    const p = await planReturn(deps);
    return json(p.ok ? { ok: true, summary: p.proposal.summary, outline: p.outline } : p);
  }
  if (body.action === "return") return json(await startReturn(deps));
  if (body.action === "review") {
    const raw = await store.getCursor("weekly_review");
    return json({ review: raw ? JSON.parse(raw) : null });
  }

  if (body.action === "accept" && body.proposalId) return json(await acceptProposal(deps, body.proposalId));
  if (body.action === "test-push") {
    const { count } = await db.from("push_subscriptions").select("id", { count: "exact", head: true });
    if (!count) return json({ ok: false, message: "No phone is subscribed yet. Turn notifications on first." });
    await webPushNotifier(db, { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }).send({ title: "Coach", body: "Notifications are working.", url: "/#today", tag: "test" });
    return json({ ok: true, message: "Sent. It should arrive in a few seconds." });
  }

  // Progress screen data: power curve, streak and badges.
  if (body.action === "progress") {
    const t = today();
    const from = addDays(t, -120);
    const [curves, planned, acts, ftps, log, fitnessNow, fitnessLog, predicted] = await Promise.all([
      intervals.powerCurves(["1y", "42d"], [5, 30, 60, 180, 300, 1200, 3600]).catch(() => ({})),
      db.from("planned_sessions").select("date, is_key, status").gte("date", from).lt("date", t),
      db.from("activities").select("start_utc, is_commute").gte("start_utc", `${from}T00:00:00Z`),
      db.from("ftp_suggestions").select("source, decided_at").eq("status", "accepted"),
      db.from("progression_log").select("date, system, session, session_level, before, after, score, rpe").order("date", { ascending: false }).limit(30),
      store.getCursor("fitness"),
      db.from("fitness_estimates").select("date, ftp_w, ftp_estimate, cp_w, w_prime_j, durability_pct, direction").gte("date", from).order("date"),
      db.from("progression_log").select("date, system, predicted, success_pct, score, rpe").not("predicted", "is", null).order("date"),
    ]);
    // How often the app's predictions came true: each key session's predicted difficulty against
    // how it went, and the block's logged FTP projections.
    const records = (predicted.data ?? []).flatMap((r) => {
      const clean = cleanOutcome(r.system as System, r.score as number | null, r.rpe as number | null);
      return clean === null ? [] : [{ date: r.date as string, system: r.system as System, predicted: r.predicted as Difficulty, successPct: Number(r.success_pct), clean }];
    });
    const [blockId, projections] = await Promise.all([store.activeBlockId().catch(() => null), store.projections().catch(() => [])]);
    const levels = await store.levels(today());
    const rider = await deps.rider();
    const rideDates = new Set((acts.data ?? []).filter((a) => !a.is_commute).map((a) => String(a.start_utc).slice(0, 10)));
    const weeks = weekRecords((planned.data ?? []).map((p) => ({ date: p.date, isKey: p.is_key, status: p.status })), rideDates, rider.skeleton, from, addDays(t, -1));
    const streak = streakWeeks(weeks, t);
    return json({ calibration: calibrate(records), recentPredictions: records.slice(-8).reverse(), projections, blockId, fitness: fitnessNow ? JSON.parse(fitnessNow) : null, fitnessLog: fitnessLog.data ?? [], curves, weightKg: deps.weightKg, streak, levels, levelLog: log.data ?? [], badges: badges(weeks, streak, (ftps.data ?? []).map((f) => ({ source: f.source, date: String(f.decided_at).slice(0, 10) }))) });
  }

  // The rider changed their plan, week, gym days or events: re-plan the fortnight now.
  // An FTP edit alone: the plan's shape doesn't change (targets are % of FTP), so instead of a
  // full re-plan, Intervals.icu's FTP is updated and the week is re-sent with the new watts.
  if (body.action === "ftp-sync") {
    const ftp = Number(prof?.ftp_w);
    let message: string | undefined;
    if (ftp > 0) {
      try {
        if ((await intervals.rideFtp()) !== ftp) await (deps.writer as IntervalsWriter).setRideFtp(ftp);
      } catch (e) {
        message = `Intervals.icu FTP wasn't updated (${e instanceof Error ? e.message : "error"}); set it there by hand.`;
      }
    }
    await store.enqueue("refresh-bolt", {}, { dedupeKey: `refresh:ftp:${ftp}:${Math.floor(Date.now() / 60_000)}` });
    kickWorker(env, userId);
    return json({ ok: true, ...(message ? { message } : {}) });
  }
  if (body.action === "replan") {
    // A manual FTP edit in Settings: keep Intervals.icu (and so the Bolt's targets) in step.
    const ftp = Number(prof?.ftp_w);
    let message: string | undefined;
    if (ftp > 0) {
      try {
        const current = await intervals.rideFtp();
        if (current !== ftp) await (deps.writer as IntervalsWriter).setRideFtp(ftp);
      } catch (e) {
        message = `Intervals.icu FTP wasn't updated (${e instanceof Error ? e.message : "error"}); set it there by hand.`;
      }
    }
    // One full re-plan waiting is enough: it reads the latest settings when it runs. (One already
    // running started before this change, so a new one is queued behind it.)
    // One waiting in a retry backoff is brought forward to now.
    // Re-plans never run side by side (each would overwrite the other): with one running, the
    // new one waits behind it, and any more changes join that waiting one.
    const [waiting, running] = await Promise.all([
      db.from("jobs").select("id").eq("kind", "plan-horizon").eq("status", "queued").contains("payload", { full: true }).limit(1),
      db.from("jobs").select("id").eq("kind", "plan-horizon").eq("status", "running").limit(1),
    ]);
    const id = waiting.data?.[0]?.id as number | undefined;
    const after = running.data?.length ? Date.now() + 45_000 : Date.now();
    // Days whose time the rider changed: designed afresh, not held steady (merged into a waiting re-plan).
    const changed = (body.dates ?? []).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)).slice(0, 14);
    if (id === undefined) await store.enqueue("plan-horizon", { full: true, ...(body.design ? { design: true } : {}), ...(changed.length ? { timeChanged: changed } : {}) }, { dedupeKey: `replan:${Date.now()}`, runAfter: after });
    else {
      const prevPayload = (await db.from("jobs").select("payload").eq("id", id).maybeSingle()).data?.payload as { timeChanged?: string[] } | undefined;
      const merged = [...new Set([...(prevPayload?.timeChanged ?? []), ...changed])];
      await db.from("jobs").update({ run_after: new Date(after).toISOString(), ...(merged.length || body.design ? { payload: { ...prevPayload, full: true, ...(body.design ? { design: true } : {}), ...(merged.length ? { timeChanged: merged } : {}) } } : {}) }).eq("id", id).eq("status", "queued");
    }
    kickWorker(env, userId);
    return json({ ok: true, ...(message ? { message } : {}) });
  }

  // FTP suggestion from a test or a strong effort (spec 4.9).
  if (body.action === "ftp" && body.suggestionId) {
    const sug = (await db.from("ftp_suggestions").select("*").eq("id", body.suggestionId).maybeSingle()).data;
    if (!sug || sug.status !== "pending") return json({ ok: false, message: "This suggestion is no longer open." });
    const now = new Date().toISOString();
    if (!body.accept) {
      await db.from("ftp_suggestions").update({ status: "dismissed", decided_at: now }).eq("id", sug.id);
      return json({ ok: true });
    }
    await db.from("profile").update({ ftp_w: sug.ftp_w, ftp_source: sug.source, updated_at: now });
    await db.from("ftp_history").insert({ ftp_w: sug.ftp_w, source: sug.source === "test" ? "test" : "eftp_accepted", evidence: sug.evidence, effective_from: today() });
    await db.from("ftp_suggestions").update({ status: "accepted", decided_at: now }).eq("id", sug.id);
    let intervalsNote = "";
    try {
      await (deps.writer as IntervalsWriter).setRideFtp(sug.ftp_w);
    } catch (e) {
      intervalsNote = ` Intervals.icu wasn't updated (${e instanceof Error ? e.message : "error"}); set it there by hand.`;
    }
    // Targets are % of FTP, so the plan's shape stands: the week is re-sent with the new watts.
    await store.enqueue("refresh-bolt", {}, { dedupeKey: `refresh:ftp:${sug.id}` });
    return json({ ok: true, ftp: sug.ftp_w, message: `FTP set to ${sug.ftp_w} W. Your week is being re-sent with the new targets.${intervalsNote}` });
  }

  // "I did something else": record what was really ridden, so it's never scored against the
  // planned session or moves a level; then rebalance the coming days around it.
  if (body.action === "report" && body.date && body.kind && body.minutes) {
    const t = today();
    if (body.date > t || body.date < addDays(t, -3)) return json({ ok: false, message: "You can report rides from the last three days." });
    const label = REPORTED_KINDS.find((k) => k.kind === body.kind)?.label ?? body.kind;
    const rep = reportedSession(body.kind, body.minutes);
    const rpe = body.rpe && body.rpe >= 1 && body.rpe <= 10 ? Math.round(body.rpe) : null;
    await db.from("ride_marks").upsert({ date: body.date, rpe, kind: body.kind, minutes: Math.round(body.minutes), marked_at: new Date().toISOString() }, { onConflict: "user_id,date" });
    await store.undoLevels(body.date); // any level change from scoring against the wrong session
    const rider = await deps.rider();
    const to = addDays(t, 13);
    const was = (await store.sessionsBetween(body.date, body.date)).find((x) => x.status !== "swapped");
    const reason = `${REPORTED_REASON}: ${label.toLowerCase()}, ${Math.round(body.minutes)} min${rpe ? `, RPE ${rpe}` : ""}.`;
    if (body.date === t) {
      const current = (await store.sessionsBetween(t, to)).filter((x) => x.status !== "swapped");
      const plan = [...current.filter((x) => x.date !== t).map((x) => ({ date: x.date, slot: x.slot, libraryId: x.libraryId, params: x.params, reason: x.reason })), { date: t, slot: was?.slot ?? ("morning" as const), libraryId: rep.libraryId, params: rep.params, reason }];
      const ctx = rider.ctx(t);
      // What was ridden is a fact, not a plan: record it even if it breaks a rule (e.g. too long for the day).
      await commitPlanChange(store, deps.writer, { plan, from: t, to, ctx: { ...ctx, availability: { ...ctx.availability, [t]: Math.max(ctx.availability[t] ?? 0, body.minutes + 15) } }, reason: `Reported ride on ${t}`, rule: "reported", approvedBy: "rider", ftp: rider.ftp, forceWrite: true });
    }
    for (const r of await store.dayRides(body.date)) await store.enqueue("analyse", { activityId: r.id, date: body.date }, { dedupeKey: `analyse:${r.id}:report:${Date.now()}` });
    const payload: RebalancePayload = { date: body.date, from: was ? { libraryId: was.libraryId, params: was.params } : null, to: rep, note: `The rider reported riding ${label.toLowerCase()} for ${Math.round(body.minutes)} min${rpe ? ` at RPE ${rpe}` : ""} instead of the plan; adjust the next days for the fatigue that leaves (a hard day means an easier day next).` };
    const jobDeps: Deps = { device: account.device, store, intervals, writer: deps.writer as Deps["writer"], rider: deps.rider, today, now, llm: await planner() };
    try {
      const done = await Promise.race([rebalanceAfterSwap(jobDeps, payload, { notify: false }), new Promise<null>((res) => setTimeout(() => res(null), 75_000))]);
      if (done) return json({ ok: true, rebalanced: done.moved, summary: done.summary });
    } catch {
      // background job below
    }
    // After the inline attempt timed out (it carries on): run later, and skip if it finished.
    await store.enqueue("rebalance", { ...payload, queuedAt: new Date().toISOString() } as unknown as Record<string, unknown>, { dedupeKey: `rebalance:report:${body.date}:${Math.floor(Date.now() / 60_000)}`, runAfter: Date.now() + 90_000 });
    return json({ ok: true, rebalancing: true });
  }

  // Re-send the committed week to Intervals.icu (and so Wahoo), with today's workout starting a
  // few minutes from now so Wahoo accepts it. For when the Bolt shows an old version.
  if (body.action === "resend") {
    const t = today();
    const to = addDays(t, 13);
    const rider = await deps.rider();
    const plan = (await store.sessionsBetween(t, to)).filter((x) => x.status === "planned").map((x) => ({ date: x.date, slot: x.slot, libraryId: x.libraryId, params: x.params, reason: x.reason }));
    const r = await commitPlanChange(store, deps.writer, { plan, from: t, to, ctx: rider.ctx(t), reason: `Re-sent to the ${words.unit}`, approvedBy: "rider", ftp: rider.ftp, forceWrite: true });
    if (!r.ok) return json({ ok: false, message: "Couldn't re-send the week." });
    await store.enqueue("audit", {}, { dedupeKey: `audit:resend:${Date.now()}`, runAfter: Date.now() + 60_000 });
    return json({ ok: true, written: r.written });
  }

  // Is the server still re-planning (a re-plan or rebalance queued or running)? The app polls
  // this after asking for one, so it can stop waiting even when nothing in the plan moved.
  if (body.action === "plan-status") {
    const r = await db.from("jobs").select("id").in("kind", ["plan-horizon", "rebalance"]).in("status", ["queued", "running"]).limit(1);
    return json({ busy: Boolean(r.data?.length) });
  }

  // Readiness and the recovery cadence it set (written by every plan run).
  if (body.action === "readiness") {
    const raw = await store.getCursor("readiness");
    // The morning check-in, pre-filled: today's answers if given, else what Intervals.icu has
    // today (Garmin, Oura...), else nothing.
    const t = today();
    const [mine, theirs] = await Promise.all([
      db.from("wellness_checkins").select("sleep, soreness, fatigue, stress, motivation").eq("date", t).maybeSingle(),
      intervals.wellness(t, t).catch(() => []),
    ]);
    const w = theirs[0];
    const fromIntervals = w ? Object.fromEntries(Object.entries({ sleep: w.sleepQuality, soreness: w.soreness, fatigue: w.fatigue, stress: w.stress, motivation: w.motivation }).filter(([, v]) => typeof v === "number" && v > 0)) : {};
    return json({ ...(raw ? JSON.parse(raw) : { state: null }), checkin: { date: t, done: Boolean(mine.data), values: mine.data ?? fromIntervals, prefilled: !mine.data && Object.keys(fromIntervals).length > 0 } });
  }

  // The morning check-in: saved, readiness worked out again, and the plan re-planned when the
  // state changes (amber or red today re-designs today too, so a key session can turn easy).
  if (body.action === "checkin" && body.checkin) {
    const t = today();
    const v = (x: unknown) => (typeof x === "number" && x >= 1 && x <= 4 ? Math.round(x) : null);
    const c = body.checkin;
    const was = (JSON.parse((await store.getCursor("readiness")) ?? "null") as { state?: string } | null)?.state ?? null;
    const up = await db.from("wellness_checkins").upsert({ date: t, sleep: v(c.sleep), soreness: v(c.soreness), fatigue: v(c.fatigue), stress: v(c.stress), motivation: v(c.motivation) }, { onConflict: "user_id,date" });
    if (up.error) return json({ error: up.error.message }, 500);
    const r = (await loadRider(db, intervals, t)).readiness;
    let replanning = false;
    if (r.state !== was) {
      const rodeToday = (await store.dayRides(t)).length > 0;
      const dates = r.state !== "green" && !rodeToday ? [t] : [];
      await store.enqueue("plan-horizon", { mend: "readiness change", ...(dates.length ? { timeChanged: dates } : {}) }, { dedupeKey: `checkin:${t}:${r.state}` });
      replanning = true;
    }
    return json({ ok: true, readiness: r, replanning });
  }

  // Delivery to the Bolt: the last hourly check of Intervals.icu (and its Wahoo upload).
  if (body.action === "bolt-status") {
    const raw = await store.getCursor("bolt_status");
    return json(raw ? JSON.parse(raw) : { ok: null });
  }

  // One-tap swap from the ride carousel: validated and committed like any other change.
  // Edit day's ride menu, judged on the server's own view of the plan (the same one the swap is
  // checked against), so everything offered can be saved.
  if (body.action === "options" && body.date) {
    const t = today();
    const rider = await deps.rider();
    const base = rider.ctx(t);
    // Where the rider will ride, as chosen in Edit day before saving (indoors rules out road formats).
    const others = (base.indoorDays ?? []).filter((d) => d !== body.date);
    const ctx = typeof body.indoor === "boolean" ? { ...base, indoorDays: body.indoor ? [...others, body.date] : others } : base;
    const plan = (await store.sessionsBetween(t, addDays(t, 13))).filter((x) => x.status === "planned").map((x) => ({ date: x.date, slot: x.slot, libraryId: x.libraryId, params: x.params }));
    const minutes = Math.max(0, Math.min(600, Math.round(body.minutes ?? ctx.availability[body.date] ?? 0)));
    const weekType = rider.skeleton.find((w) => w.start === weekStart(body.date!))?.type ?? "base";
    return json({ ok: true, minutes, groups: rideMenu({ date: body.date, minutes, plan, ctx, ftp: rider.ftp, levels: await store.levels(t), weekType }) });
  }
  if (body.action === "swap" && body.date) {
    const jobDeps: Deps = { device: account.device, store, intervals, writer: deps.writer as Deps["writer"], rider: deps.rider, today, now, llm: await planner() };
    const r = await riderSwap(jobDeps, { date: body.date, ...(body.libraryId ? { libraryId: body.libraryId, params: body.params ?? {} } : {}) });
    if (r.ok) {
      // Rebalance the following days now, while the rider waits, so the plan updates instantly.
      // If Claude is slow or fails, the background job finishes it and notifies.
      const payload = r.payload;
      try {
        const done = await Promise.race([rebalanceAfterSwap(jobDeps, payload, { notify: false }), new Promise<null>((res) => setTimeout(() => res(null), 75_000))]);
        if (done) return json({ ok: true, rebalanced: done.moved, summary: done.summary });
      } catch {
        // fall through to the background job
      }
      // After the inline attempt timed out (it carries on): run later, and skip if it finished.
      await store.enqueue("rebalance", { ...payload, queuedAt: new Date().toISOString() } as unknown as Record<string, unknown>, { dedupeKey: `rebalance:${body.date}:${Math.floor(Date.now() / 60_000)}`, runAfter: Date.now() + 90_000 });
      return json({ ok: true, rebalancing: true });
    }
    return json({ ok: false, message: r.message });
  }
  if (body.action === "keep" && body.proposalId) {
    await deps.coachStore.setProposalStatus(body.proposalId, "kept");
    return json({ ok: true });
  }
  if (body.action !== "message" || !body.text?.trim()) return json({ error: "bad request" }, 400);

  // A guest rider's AI is off unless they use their own key or the owner gives them a monthly limit.
  const say = (text: string) => json({ text, proposals: [], unmatched: [] });
  const key = await claude();
  if (!key) {
    if (account.isOwner) return say("Coach chat needs a Claude key on the server.");
    if (account.ownClaude) return say("You've reached the monthly Claude limit you set. Raise it in Settings to carry on. Your plan works as normal.");
    return say(account.aiCapGbp > 0 ? "The coach has reached this month's limit. Your plan carries on as normal." : "Coach chat isn't switched on for your account. Use Edit day to change your plan.");
  }

  // Spend cap.
  const spent = await spentThisMonth(store, today());
  if (spent >= CHAT_STOP_GBP) return json({ text: `Chat is paused until next month: this month's Claude spend has reached £${CHAT_STOP_GBP}. Planning and debriefs carry on.`, proposals: [], unmatched: [] });
  if (spent >= CHAT_LIMIT_GBP) {
    const { count } = await db.from("chat_messages").select("id", { count: "exact", head: true }).eq("role", "user").gte("created_at", `${today()}T00:00:00Z`);
    if ((count ?? 0) >= 10) return json({ text: "Chat is limited to 10 messages a day for the rest of the month to stay under budget.", proposals: [], unmatched: [] });
  }

  const rows = (await db.from("chat_messages").select("role, content").eq("thread_id", thread).order("id", { ascending: false }).limit(HISTORY_MESSAGES)).data ?? [];
  const history = textHistory(rows.reverse() as ChatMessage[]);

  const r0 = await deps.rider();
  const ctx = r0.ctx(today());
  const memory = (await db.from("coach_memory").select("text").eq("active", true)).data ?? [];
  const context = `Today is ${today()} (Europe/London). Rider: FTP ${r0.ftp} W, weight ${deps.weightKg} kg, goal ${r0.goal}${prof?.rider_type ? `, rider type ${prof.rider_type}, ${prof.approach ?? "balanced"} build (sets the hours and hard sessions a week; changed in Settings)` : ""}. Fitness ${Math.round(ctx.ctl)}, fatigue ${Math.round(ctx.atl)}, form ${Math.round(ctx.ctl - ctx.atl)}. Rider notes: ${memory.map((m) => m.text).join("; ") || "none"}.${account.device === "garmin" ? " They ride with a Garmin, not a Bolt: say Garmin and Garmin Connect." : ""}`;

  const llm = llmOverride ?? new AnthropicChatLlm({ apiKey: key });
  let turn: Awaited<ReturnType<typeof coachTurn>>;
  try {
    turn = await coachTurn(llm, deps, history, body.text.trim(), context);
  } catch (e) {
    const problem = account.ownClaude ? ownKeyProblem(e) : null;
    if (problem) return say(problem);
    throw e;
  }
  for (const u of turn.usage) await store.logUsage({ route: "coach-chat", ...u, costGbp: costGbp(u.model, u), at: new Date().toISOString() });

  // Store the turn verbatim: user text, then each assistant message and tool-result message.
  // Every row names every column: rows saved together with one missing get null, not the default.
  const toStore: { role: "user" | "assistant"; content: unknown; unmatched_numbers: string[] }[] = [{ role: "user", content: body.text.trim(), unmatched_numbers: [] }];
  turn.assistantContent.forEach((c, i) => {
    toStore.push({ role: "assistant", content: c, unmatched_numbers: i === turn.assistantContent.length - 1 ? turn.unmatched : [] });
    const results = turn.toolMessages[i];
    if (results) toStore.push({ role: "user", content: results, unmatched_numbers: [] });
  });
  // If the history can't be saved, still show the reply, but say so: the next turn won't remember it.
  const saved = await db.from("chat_messages").insert(toStore.map((m) => ({ ...m, thread_id: thread })));
  if (saved.error) console.error("chat_messages insert failed", saved.error.message);

  const cards = [];
  for (const id of turn.proposals) {
    const p = await deps.coachStore.getProposal(id);
    if (p) cards.push(proposalCard(p, r0.ftp));
  }
  return json({ text: turn.text, proposals: cards, unmatched: turn.unmatched, horizonEnd: addDays(today(), 13), ...(saved.error ? { warning: "This reply couldn't be saved, so the coach won't remember it next time." } : {}) });
}

/** Start the job worker now instead of waiting for the next minute's cron tick. */
export function kickWorker(env: Env, rider: string) {
  if (!env.SUPABASE_URL || !env.CRON_SECRET) return;
  const p = fetch(`${env.SUPABASE_URL}/functions/v1/job-worker`, { method: "POST", headers: { "x-cron-secret": env.CRON_SECRET, "Content-Type": "application/json" }, body: JSON.stringify({ rider }) }).catch(() => undefined);
  (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime?.waitUntil?.(p);
}
