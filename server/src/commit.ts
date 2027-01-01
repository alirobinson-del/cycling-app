// commitPlanChange (spec 4.6): the ONLY path that writes planned workouts to Intervals.icu.
// validate -> compile with round-trip check -> upsert committed days -> store -> log.
// Committed days (today to today+6) are never deleted on Intervals.icu, because deletes don't
// reliably reach the Bolt (M0b spike); a dropped committed session is overwritten instead.

import {
  addDays,
  briefing,
  buildSession,
  compileChecked,
  durationS,
  estimateTss,
  LIBRARY_BY_ID,
  type PlannedSessionInput,
  sameParams,
  sessionTitle,
  validate,
  type ValidationContext,
  type ValidationResult,
} from "@coach/core";
import type { IntervalsEvent } from "./intervals";
import type { IntervalsWriter } from "./intervals-write";
import type { PlanChange, Store, StoredSession } from "./store";

export const COMMITTED_DAYS = 7;
const DROPPED: PlannedSessionInput["libraryId"] = "recovery-spin";
/** What a dropped day says while the rider is ill or injured: rest, with no ride suggested. (The
 * event is overwritten rather than deleted, because a deletion doesn't reach the Bolt.) */
const RESTING = "You're off until you say you're ready, so there's nothing to ride. Tell the coach when you are.";

export interface CommitInput {
  /** The full desired plan for [from, to]. Days with no session are rest days. */
  plan: (PlannedSessionInput & { reason: string })[];
  from: string;
  to: string;
  ctx: ValidationContext;
  reason: string;
  rule?: string;
  approvedBy: PlanChange["approvedBy"];
  /** Rider FTP, for watts in the workout briefing. */
  ftp?: number;
  /** Re-send committed days even if unchanged (the stored plan as-is; not re-validated). */
  forceWrite?: boolean;
  /** For accepted chat proposals: the plan the proposal was made against (spec 4.6 re-validation). */
  expectedBefore?: StoredSession[];
}

export type CommitResult =
  | { ok: true; written: number; validation: ValidationResult }
  | { ok: false; reason: "invalid"; validation: ValidationResult }
  | { ok: false; reason: "stale"; message: string };

export function externalId(s: Pick<PlannedSessionInput, "date" | "slot">): string {
  return `coach-${s.date}-${s.slot}`;
}

/** Start time sent to Intervals.icu. Wahoo won't take a workout dated today whose start time has
 * already passed, so a change to today's workout (which used to start at 00:00) never reached
 * the Bolt. Today's workout starts a few minutes from now (Europe/London); other days at 06:00. */
export function startLocal(date: string, nowMs: number = Date.now()): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs + 10 * 60_000));
  const get = (t: string) => parts.find((x) => x.type === t)!.value;
  const soon = `${get("year")}-${get("month")}-${get("day")}`;
  if (soon === date) return `${date}T${get("hour")}:${get("minute")}:00`;
  return `${date}T06:00:00`;
}

/** The workout's name on Intervals.icu. The audit (audit.ts) expects exactly this. */
export function eventName(s: Pick<StoredSession, "reason" | "status" | "libraryId" | "params">): string {
  // A day that became rest is named as such, so it's never mistaken for a planned session.
  return s.reason === RESTING ? "Rest: nothing to ride" : s.status === "swapped" ? "Rest day (optional easy spin)" : sessionTitle(s.libraryId, s.params);
}

function toEvent(s: StoredSession, ftp: number | undefined, ftpNote = ""): IntervalsEvent {
  const w = buildSession(s.libraryId, s.params);
  const text = compileChecked(w); // throws if the round trip fails; nothing is written
  const entry = LIBRARY_BY_ID[s.libraryId];
  // A briefing above the steps (what, how hard, how to ride it); the Bolt shows it with the workout.
  const brief = ftp && entry ? `${briefing(w, entry.energySystem, ftp, { minutes: durationS(w) / 60, tss: estimateTss(w), outdoorNotes: entry.outdoorNotes })}\n\n` : "";
  return {
    category: "WORKOUT",
    // An indoor day goes as a virtual ride, so Wahoo sends it to the trainer to ride in ERG.
    type: s.indoor ? "VirtualRide" : "Ride",
    start_date_local: startLocal(s.date),
    name: eventName(s),
    description: s.reason === RESTING ? `${text}\n${RESTING}`.trim() : `${s.indoor ? "Indoors on the trainer: ride it in ERG.\n\n" : ""}${brief}${text}\n${s.reason}${ftpNote}`.trim(),
    external_id: s.externalId,
    moving_time: durationS(w),
    icu_training_load: Math.round(estimateTss(w)),
  };
}

// Indoors or out is part of the session: a day moved indoors (or back) is the same workout sent
// again, to the trainer as a virtual ride or to the Bolt as a road ride.
const sameSession = (a: StoredSession, b: StoredSession) => a.libraryId === b.libraryId && sameParams(a.params, b.params) && a.reason === b.reason && Boolean(a.indoor) === Boolean(b.indoor);

export async function commitPlanChange(store: Store, writer: Pick<IntervalsWriter, "upsertEvents" | "deleteEvent">, inputIn: CommitInput): Promise<CommitResult> {
  let input = inputIn;
  const { ctx, from, to } = input;
  const lastCommitted = addDays(ctx.today, COMMITTED_DAYS - 1);
  const before = await store.sessionsBetween(from, to);

  if (input.expectedBefore) {
    const key = (xs: StoredSession[]) => JSON.stringify(xs.map((s) => [s.externalId, s.libraryId, s.params]).sort());
    if (key(input.expectedBefore) !== key(before)) return { ok: false, reason: "stale", message: "The plan has changed since this was proposed. Ask the coach to re-propose." };
  }

  // 0. Today's workout may already be on the Bolt or being ridden: only the rider's own changes
  // (or an active health flag) can change it. Automatic re-plans keep it exactly as it was.
  const todayLocked = input.approvedBy !== "rider" && !ctx.healthFlags.some((f) => !f.clearedAt);
  // A rest day today stays rest too (once a plan exists), so an automatic re-plan never adds a
  // workout to a day the rider may already have ridden or written off.
  if (todayLocked && before.some((b) => b.status === "planned")) {
    const keepToday = before.filter((b) => b.date === ctx.today && b.status === "planned").map((b) => ({ date: b.date, slot: b.slot, libraryId: b.libraryId, params: b.params, reason: b.reason }));
    input = { ...input, plan: [...input.plan.filter((s) => s.date !== ctx.today), ...keepToday] };
  }

  // 1. Validate the whole window, including days the change doesn't touch.
  // (A forced re-send of the stored plan isn't a change, so it isn't re-judged against today's rules.)
  const validation = validate(input.plan, ctx);
  if (!validation.ok && !input.forceWrite) return { ok: false, reason: "invalid", validation };

  // 2. Build the new stored sessions.
  // A session that only moved slot on the same day keeps its event (and external id), so the
  // Bolt gets an overwrite rather than a second workout next to a leftover spin.
  const indoor = new Set(ctx.indoorDays ?? []);
  const claimed = new Set(input.plan.map(externalId).filter((id) => before.some((b) => b.externalId === id)));
  const after: StoredSession[] = input.plan.map((s) => {
    let prev = before.find((b) => b.externalId === externalId(s));
    if (!prev) {
      prev = before.find((b) => b.date === s.date && !claimed.has(b.externalId) && b.status !== "done");
      if (prev) claimed.add(prev.externalId);
    }
    return {
      ...s,
      externalId: prev?.externalId ?? externalId(s),
      horizonState: s.date <= lastCommitted ? "committed" : "draft",
      isKey: Boolean(LIBRARY_BY_ID[s.libraryId]?.isKey),
      status: "planned",
      ...(indoor.has(s.date) ? { indoor: true } : {}),
      ...(prev?.intervalsEventId !== undefined ? { intervalsEventId: prev.intervalsEventId } : {}),
    };
  });

  // 3. Committed sessions that disappear are overwritten with an optional easy spin, never deleted.
  for (const b of before) {
    if (b.date < ctx.today || b.date > lastCommitted) continue;
    if (after.some((a) => a.externalId === b.externalId)) continue;
    if (b.intervalsEventId === undefined) continue; // never reached Intervals.icu
    after.push({ ...b, libraryId: DROPPED, params: { minutes: 30 }, reason: ctx.healthFlags.some((f) => !f.clearedAt) ? RESTING : "Plan changed: this day is now rest. Optional easy spin if you fancy it.", isKey: false, horizonState: "committed", status: "swapped" });
  }

  // 4. Write committed days that changed. Compile everything first so a failure writes nothing.
  const toWrite = after.filter((a) => a.date >= ctx.today && a.date <= lastCommitted).filter((a) => {
    const prev = before.find((b) => b.externalId === a.externalId);
    return input.forceWrite || !prev || !sameSession(prev, a) || prev.intervalsEventId === undefined;
  });
  const events = toWrite.map((s) => toEvent(s, input.ftp));
  if (events.length) {
    const saved = await writer.upsertEvents(events);
    for (const ev of saved) {
      const s = after.find((a) => a.externalId === ev.external_id);
      if (s && ev.id !== undefined) s.intervalsEventId = ev.id;
    }
  }

  // 5. Draft days that were somehow pushed earlier and are now dropped: safe to delete.
  for (const b of before) {
    if (b.date <= lastCommitted || b.intervalsEventId === undefined) continue;
    if (!after.some((a) => a.externalId === b.externalId)) await writer.deleteEvent(b.intervalsEventId);
  }

  await store.replaceSessions(from, to, after);
  await store.logChange({ before, after, reason: input.reason, ...(input.rule ? { rule: input.rule } : {}), approvedBy: input.approvedBy, at: new Date().toISOString() });
  return { ok: true, written: events.length, validation };
}
