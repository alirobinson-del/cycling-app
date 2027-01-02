// Moving ahead in the plan: a rider's own override, in two steps. The preview works out the whole
// fortnight as it would be and saves nothing; confirming needs the preview's stamp, so a plan that
// has changed since the rider looked is shown again rather than applied. By rule, no AI.
import { addDays, type Advance, advanceOptions, advanceTo, type AdvanceOption, buildSession, LIBRARY_BY_ID, type PlannedSessionInput, range, returnAfter, type ReturnAnswer, returnCheckDue, returnRamp, sessionTitle, stageOn, summarise, type Unrecorded, weekStart } from "@coach/core";
import { commitPlanChange } from "./commit";
import type { CoachDeps } from "./coach";
import { REPORTED_REASON, RIDER_SWAP_REASON } from "./jobs";
import { planWithRules } from "./planner-ai";
import type { RiderDb } from "./rider-db";

/** The rider as they'd be after a move (or after undoing one). */
export interface MoveView extends Advance {
  /** Undoing: put the return back to what it was (null = the day the flag was cleared). */
  rampBack?: string | null;
  unrecorded?: Unrecorded;
  /** Undoing: leave this move's unrecorded riding out. */
  without?: number;
}

export interface MoveRequest {
  choice: string;
  /** Riding the app never saw: hours a week, for how many weeks up to yesterday. */
  hours: number;
  weeks: number;
}

export interface FortnightLine { hours: number; keys: number }
export interface MovePreview {
  label: string;
  /** Next seven days and the seven after: as planned now, and after the move. */
  now: [FortnightLine, FortnightLine];
  then: [FortnightLine, FortnightLine];
  firstHard?: { date: string; name: string };
  cautions: string[];
  /** The rider has to say this is true before confirming. */
  declare: string;
  stamp: string;
}

type Plan = (PlannedSessionInput & { reason: string })[];
const fail = (message: string) => ({ ok: false as const, message });
const MAX_WEEKS = 6;

function lines(plan: PlannedSessionInput[], from: string): [FortnightLine, FortnightLine] {
  const week = (a: string) => {
    const s = plan.filter((x) => x.date >= a && x.date < addDays(a, 7));
    return { hours: Math.round(s.reduce((t, x) => t + summarise(buildSession(x.libraryId, x.params)).minutes, 0) / 30) / 2, keys: s.filter((x) => LIBRARY_BY_ID[x.libraryId]?.isKey).length };
  };
  return [week(from), week(addDays(from, 7))];
}

/** Short fingerprint of what the rider was shown. */
function stampOf(x: unknown): string {
  let h = 5381;
  for (const c of JSON.stringify(x)) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h.toString(36);
}

/** The fortnight under a changed view of the rider. Today stays as it is unless `openToday`: it may be
 * ridden already, and it's on the head unit. Rides the rider chose are kept where the rules still allow them. */
async function replan(d: CoachDeps, view: MoveView, openToday = false) {
  const today = d.today();
  const rider = await d.moving!.rider(view);
  const base = rider.ctx(today);
  const to = addDays(today, 13);
  const before = await d.store.sessionsBetween(today, to);
  const live = before.filter((s) => s.status !== "swapped");
  const keep = (own: boolean): Plan => live.filter((s) => (s.date === today && !openToday) || (own && (s.reason === RIDER_SWAP_REASON || s.reason.startsWith(REPORTED_REASON)))).map(({ date, slot, libraryId, params, reason }) => ({ date, slot, libraryId, params, reason }));
  // A ride that's kept was already agreed, so its day has room for it even if the day's time has changed since.
  const kept = keep(true).map((s) => [s.date, Math.max(base.availability[s.date] ?? 0, Math.ceil(summarise(buildSession(s.libraryId, s.params)).minutes))] as const);
  const ctx = { ...base, availability: { ...base.availability, ...Object.fromEntries(kept) } };
  const levels = await d.store.levels(today);
  const run = (fixed: Plan) => planWithRules({ today, goal: rider.goal, skeleton: rider.skeleton, ctx, ftp: rider.ftp, levels, fixed, open: range(addDays(today, openToday ? 0 : 1), openToday ? 14 : 13).filter((x) => !fixed.some((s) => s.date === x)) });
  let out = run(keep(true));
  if (!out.validation.ok) out = run(keep(false));
  return { rider, ctx, to, before, live, plan: out.plan as Plan, validation: out.validation };
}

const NO_FIT = "The training rules don't allow that move";
const why = (v: { findings: { severity: string; message: string }[] }) => v.findings.find((f) => f.severity === "fail")?.message ?? "no plan fits";

export async function planMove(d: CoachDeps, req: MoveRequest) {
  if (!d.moving) return fail("The plan can't be moved here.");
  const today = d.today();
  const hours = Math.round(Math.min(25, Math.max(0, Number(req.hours) || 0)) * 2) / 2;
  const weeks = Math.round(Math.min(MAX_WEEKS, Math.max(0, Number(req.weeks) || 0)));
  const current = await d.rider();
  const c0 = current.ctx(today);
  const option: AdvanceOption | undefined = advanceOptions(c0.healthFlags, current.skeleton, today, await d.moving.hasRace()).find((o) => o.id === req.choice);
  if (!option) return fail("That week isn't one you can move to any more. Close this and open it again.");
  const unrecorded: Unrecorded | undefined = hours > 0 && weeks > 0 ? { from: addDays(today, -7 * weeks), to: addDays(today, -1), hoursAWeek: hours } : undefined;
  const view: MoveView = { ...advanceTo(option.id, c0.healthFlags, today), ...(unrecorded ? { unrecorded } : {}) };
  const r = await replan(d, view);
  if (!r.validation.ok) return fail(`${NO_FIT} (${why(r.validation).replace(/\.$/, "")}). Try an earlier week.`);

  const now = lines(r.live, today);
  const then = lines(r.plan, today);
  const ramp = returnRamp(c0.healthFlags, today);
  const stage = stageOn(ramp, today);
  // What they've really been doing: the last fortnight, recorded and estimated.
  const lately = r.ctx.history.filter((h) => h.date >= addDays(today, -14)).reduce((t, h) => t + h.minutes, 0) / 120;
  const firstHard = r.plan.find((s) => s.date > today && LIBRARY_BY_ID[s.libraryId]?.isKey);
  const cautions: string[] = [];
  const peak = Math.max(then[0].hours, then[1].hours);
  if (peak > lately * 1.3 + 0.5) cautions.push(`This asks for up to ${peak} h a week. Your last two weeks come to about ${Math.round(lately * 2) / 2} h a week, so it's a big step up.`);
  if (ramp && stage !== null) cautions.push(`You were off for ${ramp.daysOff} days, and this skips ${option.id.startsWith("week:") ? "the rest" : "part"} of the build back. Fitness comes back faster than tendons, bones and scar tissue do.`);
  const sys = firstHard && LIBRARY_BY_ID[firstHard.libraryId]?.energySystem;
  if (ramp && (sys === "vo2" || sys === "anaerobic" || sys === "sprint")) cautions.push("Your first hard session would be a very hard one. The build back would have started you on controlled threshold work.");
  if (option.id.startsWith("week:") && view.weeks > 1) cautions.push(`You skip ${view.weeks} weeks of the block. What they'd have built, the plan assumes you already have.`);
  const preview: MovePreview = {
    label: option.label,
    now,
    then,
    ...(firstHard ? { firstHard: { date: firstHard.date, name: sessionTitle(firstHard.libraryId, firstHard.params) } } : {}),
    cautions,
    declare: ramp ? "I've been riding at about this level without pain or symptoms" : "I've already done training like the weeks I'm skipping",
    stamp: stampOf([option.id, hours, weeks, r.plan.map((s) => [s.date, s.libraryId, s.params])]),
  };
  return { ok: true as const, preview, view, ...r };
}

export async function confirmMove(d: CoachDeps, req: MoveRequest & { stamp?: string; declared?: boolean }) {
  const p = await planMove(d, req);
  if (!p.ok) return p;
  if (!req.declared) return fail("Tick the box first: the plan relies on it being true.");
  if (req.stamp !== p.preview.stamp) return { ok: false as const, changed: true as const, message: "Your plan has changed since you looked. Check it again before moving." };
  const r = await commitPlanChange(d.store, d.writer, { plan: p.plan, from: d.today(), to: p.to, ctx: p.ctx, reason: `You moved ahead to ${p.preview.label.charAt(0).toLowerCase()}${p.preview.label.slice(1)}.`, rule: "moved ahead", approvedBy: "rider", expectedBefore: p.before, ftp: p.rider.ftp });
  if (!r.ok) return fail(r.reason === "stale" ? r.message : `${NO_FIT} (${why(r.validation)}).`);
  await d.moving!.save(p.view, p.preview.label);
  await d.store.setCursor("horizon_end", p.to);
  return { ok: true as const, written: r.written, label: p.preview.label };
}

/** Put the plan back where it was before the latest move. */
export async function undoMove(d: CoachDeps) {
  const last = await d.moving?.last();
  if (!last) return fail("There's no move to undo.");
  const r = await replan(d, last.view);
  if (!r.validation.ok) return fail(`The old plan doesn't fit any more (${why(r.validation)}).`);
  const w = await commitPlanChange(d.store, d.writer, { plan: r.plan, from: d.today(), to: r.to, ctx: r.ctx, reason: "You undid the move ahead.", rule: "move undone", approvedBy: "rider", expectedBefore: r.before, ftp: r.rider.ftp });
  if (!w.ok) return fail(w.reason === "stale" ? w.message : `The old plan doesn't fit any more (${why(w.validation)}).`);
  await last.undo();
  await d.store.setCursor("horizon_end", r.to);
  return { ok: true as const, written: w.written };
}

// ---------- After each week back ----------

export interface ReturnCheck { week: number; weeks: number; end: string }

/** The week of the return to ask about, if one has just ended. */
export async function returnCheck(d: CoachDeps): Promise<ReturnCheck | null> {
  const due = await dueNow(d);
  return due && { week: due.stage + 1, weeks: due.ramp.stages.length, end: due.end };
}
async function dueNow(d: CoachDeps) {
  if (!d.moving) return null;
  const [rider, seen] = await Promise.all([d.rider(), d.moving.checks()]);
  return returnCheckDue(rider.ctx(d.today()).healthFlags, d.today(), seen.answered, seen.movedOn);
}

/** How the week went, in one tap. Fine: the plan carries on. Tough: that week again. Hurt: back to the
 * week before it. By rule, no AI, and nothing is saved unless the plan could be changed to match. */
export async function answerReturn(d: CoachDeps, answer: ReturnAnswer, end: string) {
  const due = await dueNow(d);
  if (!d.moving || !due || due.end !== end) return fail("That week has already been answered, or it's too long ago to ask about.");
  const today = d.today();
  const last = due.stage === due.ramp.stages.length - 1;
  const ridden = await d.moving.riddenToday();
  const from = returnAfter(answer, due.stage, ridden ? addDays(today, 1) : today);
  if (!from) {
    await d.moving.saveCheck(null, end, answer);
    return { ok: true as const, changed: false, message: last ? "That was the last week of your return. You're back to normal training." : answer === "easy" ? "Good. The next week steps up as planned. If you're further on than that, you can move ahead in Plan." : "Good. The next week steps up as planned." };
  }
  // A week repeated at reduced hours puts the block back a week too, so it isn't a week of the block
  // lost. Not with a race booked, whose date doesn't move.
  const repeats = due.ramp.stages[answer === "tough" ? due.stage : Math.max(0, due.stage - 1)]!;
  const view: MoveView = { rampFrom: from, weeks: repeats.share < 0.8 && (await d.moving.canDelay()) ? -1 : 0 };
  const r = await replan(d, view, !ridden);
  if (!r.validation.ok) return fail(`The plan couldn't be changed (${why(r.validation)}). Ask the coach to take the week easier.`);
  const reason = answer === "tough" ? `Week ${due.stage + 1} of your return was tough, so it repeats before stepping up.` : "Something hurt, so your return has eased back a week.";
  const w = await commitPlanChange(d.store, d.writer, { plan: r.plan, from: today, to: r.to, ctx: r.ctx, reason, rule: "return check", approvedBy: "rider", expectedBefore: r.before, ftp: r.rider.ftp });
  if (!w.ok) return fail(w.reason === "stale" ? w.message : `The plan couldn't be changed (${why(w.validation)}).`);
  await d.moving.saveCheck(view, end, answer);
  await d.store.setCursor("horizon_end", r.to);
  return { ok: true as const, changed: true, message: answer === "tough" ? "You'll repeat that week before stepping up." : "Your return has eased back a week. Stop if it hurts on a ride. If it doesn't settle in a few days, mark yourself injured in Settings and see a doctor or physio." };
}

// ---------- Saving ----------

export const UNDO_DAYS = 14;
interface MoveRow { id: number; made_on: string; ramp_moved: boolean; ramp_from_before: string | null; weeks: number; block_id: number | null }
const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

/** The database side of a move. `reload` drops the cached rider, `rider` loads one under a view. */
export function moveStore(db: RiderDb, today: () => string, rider: NonNullable<CoachDeps["moving"]>["rider"], reload: () => void): NonNullable<CoachDeps["moving"]> {
  const block = async () => must(await db.from("blocks").select("id, start_date, goals(target_date)").eq("status", "active").order("start_date", { ascending: false }).limit(1).maybeSingle()) as unknown as { id: number; start_date: string; goals: { target_date: string | null } | null } | null;
  const flags = async () => must(await db.from("health_flags").select("cleared_at, ramp_from").not("cleared_at", "is", null).order("cleared_at", { ascending: false }).limit(1)) as { cleared_at: string; ramp_from: string | null }[];
  const setRamp = async (from: string | null) => {
    const f = (await flags())[0];
    if (f) must(await db.from("health_flags").update({ ramp_from: from }).eq("cleared_at", f.cleared_at));
  };
  const raced = async () => Boolean((await block())?.goals?.target_date);
  const shiftBlock = async (id: number, weeks: number) => {
    const b = await block();
    if (!weeks || !b || b.id !== id) return;
    must(await db.from("blocks").update({ start_date: addDays(b.start_date, -7 * weeks) }).eq("id", id));
    // Cadence decisions are filed under the block's first Monday, so they move with it.
    const row = must(await db.from("app_state").select("value").eq("key", "cursor:readiness").maybeSingle()) as { value: string } | null;
    const v = row ? (JSON.parse(row.value) as { cadence?: { blockStart: string } }) : null;
    if (v?.cadence) must(await db.from("app_state").upsert({ key: "cursor:readiness", value: JSON.stringify({ ...v, cadence: { ...v.cadence, blockStart: addDays(v.cadence.blockStart, -7 * weeks) } }), updated_at: new Date().toISOString() }));
  };
  return {
    rider,
    hasRace: raced,
    canDelay: async () => {
      const b = await block();
      return Boolean(b && !b.goals?.target_date && addDays(b.start_date, 7) <= weekStart(today()));
    },
    checks: async () => {
      const since = addDays(today(), -60);
      const [done, moved] = await Promise.all([
        db.from("return_checks").select("week_end").gte("week_end", since),
        db.from("plan_moves").select("made_on").is("undone_at", null).eq("ramp_moved", true).order("id", { ascending: false }).limit(1),
      ]);
      return { answered: (must(done) as { week_end: string }[]).map((x) => x.week_end), movedOn: (must(moved) as { made_on: string }[])[0]?.made_on ?? null };
    },
    riddenToday: async () => {
      const t = today();
      const [a, m] = await Promise.all([
        db.from("activities").select("intervals_id").gte("start_utc", `${t}T00:00:00Z`).limit(1),
        db.from("ride_marks").select("date").eq("date", t).limit(1),
      ]);
      return (must(a) as unknown[]).length > 0 || (must(m) as unknown[]).length > 0;
    },
    saveCheck: async (view, weekEnd, answer) => {
      must(await db.from("return_checks").insert({ week_end: weekEnd, answer, made_on: today(), changed: Boolean(view) }));
      if (!view) return;
      if (view.rampFrom) await setRamp(view.rampFrom);
      const b = await block();
      if (b) await shiftBlock(b.id, view.weeks);
      reload();
    },
    save: async (view, label) => {
      const b = await block();
      must(await db.from("plan_moves").insert({
        made_on: today(), label, ramp_moved: Boolean(view.rampFrom), ramp_from_before: view.rampFrom ? ((await flags())[0]?.ramp_from ?? null) : null, weeks: view.weeks, block_id: b?.id ?? null,
        unrecorded_from: view.unrecorded?.from ?? null, unrecorded_to: view.unrecorded?.to ?? null, unrecorded_hours: view.unrecorded?.hoursAWeek ?? null,
      }));
      if (view.rampFrom) await setRamp(view.rampFrom);
      if (b) await shiftBlock(b.id, view.weeks);
      reload();
    },
    last: async () => {
      const m = (must(await db.from("plan_moves").select("id, made_on, ramp_moved, ramp_from_before, weeks, block_id").is("undone_at", null).order("id", { ascending: false }).limit(1)) as MoveRow[])[0];
      if (!m || m.made_on < addDays(today(), -UNDO_DAYS)) return null;
      const b = await block();
      // A new goal since then has its own block: there's nothing left to go back to.
      if ((m.block_id ?? null) !== (b?.id ?? null)) return null;
      // Nor if they've been off again: that return stands on its own.
      const open = must(await db.from("health_flags").select("id").or(`cleared_at.is.null,cleared_at.gt.${m.made_on}`).limit(1)) as unknown[];
      if (open.length) return null;
      // Nor if a week back was repeated since: undoing the move would undo that as well.
      const eased = must(await db.from("return_checks").select("week_end").eq("changed", true).gte("made_on", m.made_on).limit(1)) as unknown[];
      if (eased.length) return null;
      return {
        view: { weeks: -m.weeks, without: m.id, ...(m.ramp_moved ? { rampBack: m.ramp_from_before } : {}) },
        undo: async () => {
          must(await db.from("plan_moves").update({ undone_at: new Date().toISOString() }).eq("id", m.id));
          if (m.ramp_moved) await setRamp(m.ramp_from_before);
          if (m.block_id) await shiftBlock(m.block_id, -m.weeks);
          reload();
        },
      };
    },
  };
}
