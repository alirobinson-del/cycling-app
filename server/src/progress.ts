// Progress data (spec 4.9): power curve from Intervals.icu, key-session streak and badges from
// the rider's planned sessions and rides. Computed on request; nothing here changes the plan.

import { addDays, range, weekStart } from "@coach/core";

export interface WeekRecord {
  start: string; // Monday
  keysPlanned: number;
  keysDone: number;
  restDayKept: boolean;
  weekType?: string;
}

/** Consecutive completed weeks, newest first, where every planned key session was ridden and a rest or easy day was kept. Rest days never break it. */
export function streakWeeks(weeks: WeekRecord[], today: string): number {
  const done = weeks.filter((w) => addDays(w.start, 6) < today).sort((a, b) => b.start.localeCompare(a.start));
  let n = 0;
  for (const w of done) {
    if (w.keysPlanned === 0) continue; // a week with nothing key planned neither counts nor breaks it
    if (w.keysDone >= w.keysPlanned && w.restDayKept) n++;
    else break;
  }
  return n;
}

export interface Badge {
  id: string;
  name: string;
  earned: boolean;
  detail: string;
  progress?: number; // 0-1 towards it
}

export function badges(weeks: WeekRecord[], streak: number, ftpAccepted: { source: string; date: string }[]): Badge[] {
  const out: Badge[] = [];
  for (const target of [4, 8, 12]) {
    out.push({ id: `streak-${target}`, name: `${target}-week streak`, earned: streak >= target, detail: streak >= target ? `${target} weeks in a row with every key session done.` : `${streak} of ${target} weeks so far. Rest days never break it.`, progress: Math.min(1, streak / target) });
    if (streak < target) break; // show only the next streak badge to chase
  }
  const recovery = weeks.filter((w) => w.weekType === "recovery" && w.keysDone <= 1 && w.restDayKept);
  out.push({ id: "recovery", name: "Perfect recovery week", earned: recovery.length > 0, detail: recovery.length ? `Earned week of ${recovery.at(-1)!.start}: easy week kept easy.` : "Keep a recovery week genuinely easy to earn it." });
  for (const phase of ["base", "build"]) {
    const ws = weeks.filter((w) => w.weekType === phase);
    const complete = ws.length > 0 && ws.every((w) => w.keysPlanned === 0 || w.keysDone / w.keysPlanned >= 0.75);
    const finished = ws.length > 0 && ws.every((w) => w.start < weekStart(new Date().toISOString().slice(0, 10)));
    out.push({ id: `${phase}-complete`, name: `${phase === "base" ? "Base" : "Build"} complete`, earned: complete && finished, detail: complete && finished ? `Every ${phase} week done with at least three quarters of its key sessions.` : `Finish the ${phase} weeks with most key sessions done.` });
  }
  const test = ftpAccepted.find((f) => f.source === "test");
  out.push({ id: "ftp-test", name: "FTP tested", earned: Boolean(test), detail: test ? `Tested and accepted on ${test.date}.` : "Ride a planned FTP check and accept the result." });
  return out;
}

/** Group planned sessions and rides into calendar weeks. */
export function weekRecords(
  planned: { date: string; isKey: boolean; status: string }[],
  rideDates: Set<string>,
  skeleton: { start: string; type: string }[],
  from: string,
  to: string,
): WeekRecord[] {
  const starts = [...new Set(range(from, Math.max(1, (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1)).map(weekStart))];
  return starts.map((start) => {
    const days = range(start, 7);
    const keys = planned.filter((p) => p.isKey && p.status !== "swapped" && days.includes(p.date));
    return {
      start,
      keysPlanned: keys.length,
      keysDone: keys.filter((k) => rideDates.has(k.date)).length,
      restDayKept: days.some((d) => !rideDates.has(d)),
      ...(skeleton.find((w) => w.start === start) ? { weekType: skeleton.find((w) => w.start === start)!.type } : {}),
    };
  });
}
