// The weekly review: what the week held, what it means, and at most one change to accept. Worked out
// from the rides and the plan by rule, so it costs nothing and every number is the rider's own.

import { addDays, range, weekStart } from "./dates";
import { buildSession, LIBRARY_BY_ID } from "./library";
import { summarise } from "./metrics";
import { activeFlag, returnRamp, stageOn } from "./returning";
import { type PlannedSessionInput, validate, type ValidationContext } from "./validator";

export interface ReviewRide {
  date: string;
  minutes: number;
  tss: number;
  commute?: boolean;
}

export interface ReviewInput {
  /** Any day in the week under review; the review covers its Monday to `today`. */
  today: string;
  /** What was planned that week, as it stood. */
  planned: PlannedSessionInput[];
  rides: ReviewRide[];
  /** Scores (0-100) of planned sessions ridden, by date. */
  scores: Record<string, number>;
  /** Level changes this week. */
  levels: { name: string; before: number; after: number }[];
  /** The plan from tomorrow on. */
  ahead: PlannedSessionInput[];
  ctx: ValidationContext;
}

export interface WeeklyReview {
  weekStart: string;
  weekEnd: string;
  hours: number;
  plannedHours: number;
  keysDone: number;
  keysPlanned: number;
  headline: string;
  detail: string;
  suggestion?: { date: string; text: string; libraryId: string; params: Record<string, number> };
}

const minutesOf = (s: PlannedSessionInput) => summarise(buildSession(s.libraryId, s.params)).minutes;
const isKey = (s: PlannedSessionInput) => Boolean(LIBRARY_BY_ID[s.libraryId]?.isKey);
const h1 = (min: number) => Math.round(min / 6) / 10;
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long" });

export function weeklyReview(r: ReviewInput): WeeklyReview {
  const ws = weekStart(r.today);
  const days = range(ws, 7).filter((d) => d <= r.today);
  const planned = r.planned.filter((s) => days.includes(s.date));
  const rides = r.rides.filter((x) => days.includes(x.date));
  const rideMin = rides.reduce((t, x) => t + x.minutes, 0);
  const planMin = planned.reduce((t, s) => t + minutesOf(s), 0);
  const ridden = new Set(rides.filter((x) => !x.commute && x.minutes >= 20).map((x) => x.date));
  const keys = planned.filter(isKey);
  const done = keys.filter((s) => ridden.has(s.date));
  const base = { weekStart: ws, weekEnd: addDays(ws, 6), hours: h1(rideMin), plannedHours: h1(planMin), keysDone: done.length, keysPlanned: keys.length };

  if (activeFlag(r.ctx.healthFlags)) {
    return { ...base, headline: "A week for recovering", detail: `${rideMin >= 20 ? `You rode ${h1(rideMin)} hours. ` : ""}Nothing is planned or scored until you're ready. When you are, tell the coach or tap "I'm ready to ride" on Today.` };
  }
  const ramp = returnRamp(r.ctx.healthFlags, r.today);
  const stage = stageOn(ramp, r.today);
  if (ramp && stage !== null) {
    // Stages run from the day the rider came back, so say when the next one starts.
    const next = ramp.stages[stage + 1];
    const from = new Date(`${addDays(ramp.from, (stage + 1) * 7)}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
    const ahead = !next ? "normal training starts again" : next.keys === 0 ? "it's still easy, with a little more riding" : `you can add ${next.keys === 1 ? "one controlled hard session" : "a second hard session"} and a little more riding`;
    return { ...base, headline: `Easing back, week ${stage + 1} of ${ramp.stages.length}`, detail: `You rode ${h1(rideMin)} hours. From ${from}, ${ahead}. If anything hurts or you feel unusually tired, hold off and keep it easy.` };
  }

  // Easy rides ridden too hard: planned easy, ridden at well over the load an easy hour costs.
  const tooHard = planned.filter((s) => !isKey(s) && LIBRARY_BY_ID[s.libraryId]?.energySystem !== "tempo").filter((s) => {
    const x = rides.filter((y) => y.date === s.date && !y.commute);
    const min = x.reduce((t, y) => t + y.minutes, 0);
    const plan = summarise(buildSession(s.libraryId, s.params));
    return min >= 30 && x.reduce((t, y) => t + y.tss, 0) / min > (plan.tss / plan.minutes) * 1.25;
  });
  const failed = done.filter((s) => (r.scores[s.date] ?? 100) < 60);
  const up = r.levels.filter((l) => l.after - l.before >= 0.1);
  const levelText = up.length ? ` ${up.map((l) => `${l.name} level up to ${l.after.toFixed(1)}`).join(", ")}.` : "";
  const share = planMin > 0 ? rideMin / planMin : 1;
  const ahead = r.ahead.filter((s) => s.date > r.today).sort((a, b) => a.date.localeCompare(b.date));
  const offer = (s: PlannedSessionInput | undefined, libraryId: string, params: Record<string, number>, text: string): WeeklyReview["suggestion"] | undefined => {
    if (!s) return undefined;
    const trial = r.ahead.map((x) => (x === s ? { ...x, libraryId, params } : x));
    return validate(trial, r.ctx).ok ? { date: s.date, text, libraryId, params } : undefined;
  };

  if (tooHard.length >= 2) {
    // An easy day before the next hard one that really is easy.
    const before = ahead.find((s) => !isKey(s) && s.libraryId !== "recovery-spin" && ahead.some((k) => isKey(k) && k.date === addDays(s.date, 1)));
    const suggestion = before ? offer(before, "recovery-spin", { minutes: Math.max(30, Math.min(60, Math.floor(minutesOf(before) / 5) * 5)) }, `Make ${weekday(before.date)} a recovery spin, so you start ${weekday(addDays(before.date, 1))}'s hard session fresh`) : undefined;
    return { ...base, headline: "Your easy rides were too hard", detail: `${tooHard.length} easy rides came out harder than planned. That tires you for the sessions that raise your fitness. Hold the power cap shown with each easy ride.${levelText}`, ...(suggestion ? { suggestion } : {}) };
  }
  if (keys.length && done.length < keys.length) {
    return { ...base, headline: `${done.length} of ${keys.length} hard sessions done`, detail: `The plan has already moved what you missed to where it fits. The hard sessions matter most: if a week is tight, ride those and drop an easy one.${levelText}` };
  }
  if (failed.length) {
    return { ...base, headline: "The hard sessions were a stretch", detail: `${failed.length === 1 ? "One hard session" : `${failed.length} hard sessions`} fell well short of target. The next ones have been sized down to match, so there's nothing to change.` };
  }
  if (planMin >= 240 && share < 0.7) {
    const longest = ahead.filter((s) => s.date <= addDays(r.today, 7) && !isKey(s)).sort((a, b) => minutesOf(b) - minutesOf(a))[0];
    const mins = longest ? Math.floor((minutesOf(longest) * 0.75) / 15) * 15 : 0;
    const suggestion = longest && mins >= 45 ? offer(longest, "z2-endurance", { minutes: Math.min(180, mins) }, `Shorten ${weekday(longest.date)}'s ride to ${Math.min(180, mins)} minutes`) : undefined;
    return { ...base, headline: "Less riding than planned", detail: `You rode ${h1(rideMin)} of ${h1(planMin)} planned hours. A plan you finish beats a bigger one you don't. If this is your normal week, lower your weekly hours in Plan setup.`, ...(suggestion ? { suggestion } : {}) };
  }
  return { ...base, headline: "A good week, done as planned", detail: `You rode ${h1(rideMin)} hours${keys.length ? ` and finished ${keys.length === 1 ? "your hard session" : `all ${keys.length} hard sessions`}` : ""}. Nothing needs to change.${levelText}` };
}
