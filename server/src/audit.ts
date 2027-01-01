// Bolt audit (nightly): what Intervals.icu holds for the committed days must be exactly what
// the plan says, or the rider gets the wrong workout on the road (as on 28 Nov 2026).
import { buildSession, compile, durationS, sessionTitle } from "@coach/core";
import { type Device, DEVICE_WORDS } from "@coach/core";
import { eventName } from "./commit";
import { type IntervalsEvent, readAthlete } from "./intervals";
import type { StoredSession } from "./store";

export type AuditEvent = IntervalsEvent & { workout_doc?: { duration?: number } | null };

/** Intervals.icu's link to the rider's bike computer: planned workouts must be set to upload, and
 * none may have failed. */
export function auditDelivery(athlete: Record<string, unknown>, events: AuditEvent[], from: string, to: string, device: Device = "wahoo"): string[] {
  const issues: string[] = [];
  const { service } = DEVICE_WORDS[device];
  if (!readAthlete(athlete).links[device].workouts) issues.push(`Intervals.icu isn't set to send planned workouts to ${service} (Settings, ${service}, upload planned workouts)`);
  for (const e of events.filter((x) => x.external_id?.startsWith("coach-") && x.start_date_local.slice(0, 10) >= from && x.start_date_local.slice(0, 10) <= to)) {
    const errs = e.push_errors;
    if (errs && (!Array.isArray(errs) || errs.length > 0)) issues.push(`${e.start_date_local.slice(0, 10)} ${e.name}: ${service} upload failed (${JSON.stringify(errs).slice(0, 80)})`);
  }
  return issues;
}

export function auditBolt(sessions: StoredSession[], events: AuditEvent[], from: string, to: string): string[] {
  const issues: string[] = [];
  const committed = sessions.filter((s) => s.horizonState === "committed" && s.date >= from && s.date <= to && s.intervalsEventId !== undefined);
  for (const s of committed) {
    const ev = events.find((e) => e.external_id === s.externalId);
    const label = `${s.date} ${sessionTitle(s.libraryId, s.params)}`;
    if (!ev) {
      issues.push(`${label}: missing from Intervals.icu`);
      continue;
    }
    const w = buildSession(s.libraryId, s.params);
    if (ev.name !== eventName(s)) issues.push(`${label}: named "${ev.name}"`);
    if (ev.moving_time !== durationS(w)) issues.push(`${label}: ${Math.round((ev.moving_time ?? 0) / 60)} min instead of ${Math.round(durationS(w) / 60)}`);
    if (!(ev.description ?? "").includes(compile(w).trim())) issues.push(`${label}: steps differ from the plan`);
    if (ev.workout_doc && ev.workout_doc.duration !== undefined && ev.workout_doc.duration !== durationS(w)) issues.push(`${label}: Intervals.icu read it as ${Math.round(ev.workout_doc.duration / 60)} min`);
  }
  // Coach workouts in the window that the plan doesn't know about (leftovers, duplicates).
  for (const e of events.filter((x) => x.external_id?.startsWith("coach-") && x.start_date_local.slice(0, 10) >= from && x.start_date_local.slice(0, 10) <= to)) {
    if (!sessions.some((s) => s.externalId === e.external_id)) issues.push(`${e.start_date_local.slice(0, 10)}: unexpected workout "${e.name}"`);
  }
  const days = events.filter((e) => e.category === "WORKOUT" && e.external_id?.startsWith("coach-")).map((e) => e.start_date_local.slice(0, 10));
  for (const d of [...new Set(days.filter((d, i) => days.indexOf(d) !== i))]) if (d >= from && d <= to) issues.push(`${d}: two coach workouts on one day`);
  return issues;
}
