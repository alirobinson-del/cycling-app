import { describe, expect, it } from "vitest";
import { addDays, analyseRide, buildSession, buildSkeleton, FTP_CHECK, type GoalType, LIBRARY_BY_ID, nextLevel, placeFtpCheck, planHorizon, powerCap, range, rebalance, repairPlan, returnRamp, shiftedStart, summarise, validate, type ValidationContext, weeklyReview } from "../src";

const TODAY = "2026-11-30"; // Monday
const sk = buildSkeleton({ goal: "ftp", start: TODAY, hours: 11 });
const T = [75, 90, 90, 90, 60, 240, 180];
const ctx = (over: Partial<ValidationContext> = {}): ValidationContext => ({
  today: TODAY,
  skeleton: sk,
  availability: Object.fromEntries(range(TODAY, 90).map((d, i) => [d, T[i % 7]!])),
  gymDays: [],
  events: [],
  healthFlags: [],
  history: [],
  ctl: 60,
  atl: 60,
  ...over,
});
const back = (daysOff: number) => [{ kind: "injured" as const, startedAt: addDays(TODAY, -daysOff), clearedAt: TODAY }];
const isKey = (s: { libraryId: string }) => LIBRARY_BY_ID[s.libraryId]!.isKey;
const plan = (c: ValidationContext, goal: GoalType = "ftp") => planHorizon({ today: TODAY, goal, skeleton: c.skeleton, ctx: c });

describe("return to training", () => {
  it("is longer after a longer layoff, and absent while flagged or after a day or two", () => {
    expect([1, 4, 10, 20, 40].map((n) => returnRamp(back(n), TODAY)?.stages.length ?? 0)).toEqual([0, 1, 2, 3, 4]);
    expect(returnRamp([...back(20), { kind: "ill", startedAt: TODAY }], TODAY)).toBeNull();
    expect(returnRamp(back(20), addDays(TODAY, 20))).not.toBeNull();
    expect(returnRamp(back(20), addDays(TODAY, 21))).toBeNull();
  });

  it("plans an easy first week with days between, then one controlled session", () => {
    const r = plan(ctx({ healthFlags: back(20), ctl: 40, atl: 20 }));
    expect(r.result.ok).toBe(true);
    const s = r.days.flatMap((d) => d.sessions);
    const wk = (n: number) => s.filter((x) => x.date >= addDays(TODAY, n * 7) && x.date < addDays(TODAY, n * 7 + 7));
    const hours = (n: number) => wk(n).reduce((t, x) => t + summarise(buildSession(x.libraryId, x.params)).minutes, 0) / 60;
    expect(wk(0).some(isKey)).toBe(false);
    expect(wk(1).filter(isKey).map((x) => LIBRARY_BY_ID[x.libraryId]!.energySystem)).toEqual(["threshold"]);
    expect(hours(0)).toBeLessThan(hours(1));
  });

  it("never bunches hard sessions where two stages of the return meet", () => {
    for (let wd = 0; wd < 7; wd++) {
      const today = addDays(TODAY, wd);
      const c = ctx({ today, healthFlags: [{ kind: "injured", startedAt: addDays(today, -20), clearedAt: today }], ctl: 40, atl: 20 });
      const r = planHorizon({ today, days: 21, goal: "ftp", skeleton: c.skeleton, ctx: c });
      const keys = r.days.flatMap((d) => d.sessions).filter(isKey).map((s) => s.date);
      expect(r.result.findings.filter((f) => f.rule === 17 && f.severity === "fail")).toEqual([]);
      // Week 2 allows one hard session: none within seven days of it until week 3, which allows two.
      for (const d of keys.filter((k) => k < addDays(today, 14))) expect(keys.filter((k) => k > addDays(d, -7) && k <= d)).toHaveLength(1);
      for (const d of keys) expect(keys.filter((k) => k > addDays(d, -7) && k <= d).length).toBeLessThanOrEqual(2);
    }
  });

  it("rule 17 stops anyone, coach included, adding a hard session in the first week", () => {
    const f = validate([{ date: addDays(TODAY, 2), slot: "morning", libraryId: "vo2-5x4", params: {} }], ctx({ healthFlags: back(20) })).findings;
    expect(f.some((x) => x.rule === 17 && x.severity === "fail")).toBe(true);
  });

  it("moves the block on by the time lost, but never a race or past this week", () => {
    expect(shiftedStart(addDays(TODAY, -28), { startedAt: addDays(TODAY, -14) }, TODAY)).toBe(addDays(TODAY, 0));
    expect(shiftedStart(addDays(TODAY, -70), { startedAt: addDays(TODAY, -8) }, TODAY)).toBe(addDays(TODAY, -56));
    expect(shiftedStart(addDays(TODAY, -28), { startedAt: addDays(TODAY, -14) }, TODAY, "2027-03-01")).toBe(addDays(TODAY, -28));
  });
});

describe("plan repairs", () => {
  const all = range(TODAY, 14);
  it("mends back-to-back hard days without touching closed days", () => {
    const base = plan(ctx()).days.flatMap((d) => d.sessions);
    const k = base.find(isKey)!;
    const next = addDays(k.date, 1);
    const bent = [...base.filter((s) => s.date !== next), { date: next, slot: "morning" as const, libraryId: "vo2-5x4", params: {} }];
    expect(validate(bent, ctx()).ok).toBe(false);
    const fixed = repairPlan(bent, ctx(), all.filter((d) => d !== k.date));
    expect(validate(fixed, ctx()).ok).toBe(true);
    expect(fixed.find((s) => s.date === k.date)).toEqual(k);
  });

  it("a dropped hard session goes back in the same week", () => {
    const base = plan(ctx()).days.flatMap((d) => d.sessions);
    const k = base.find((s) => isKey(s) && s.date < addDays(TODAY, 4))!;
    const swapped = base.map((s) => (s === k ? { ...s, libraryId: "z2-endurance", params: { minutes: 60 } } : s));
    const out = rebalance(swapped, ctx(), { date: k.date, dropped: k, open: range(addDays(k.date, 1), 6) });
    expect(validate(out, ctx()).ok).toBe(true);
    expect(out.find((s) => s.date === k.date)!.libraryId).toBe("z2-endurance");
    expect(out.some((s) => s.libraryId === k.libraryId && s.date > k.date && s.date < addDays(TODAY, 7))).toBe(true);
  });

  it("books an FTP check only when it's due, and never while coming back", () => {
    const base = plan(ctx()).days.flatMap((d) => d.sessions);
    const has = (p: { libraryId: string }[]) => p.some((s) => s.libraryId === FTP_CHECK);
    expect(has(placeFtpCheck(base, ctx(), { stale: true, open: all }))).toBe(true);
    expect(has(placeFtpCheck(base, ctx(), { stale: false, open: all }))).toBe(false);
    expect(has(placeFtpCheck(base, ctx(), { stale: true, lastCheck: addDays(TODAY, -20), open: all }))).toBe(false);
    const c = ctx({ healthFlags: back(20), ctl: 40, atl: 20 });
    expect(has(placeFtpCheck(plan(c).days.flatMap((d) => d.sessions), c, { stale: true, open: all }))).toBe(false);
  });
});

describe("fairer scoring", () => {
  it("a missed easy ride costs half a level, a failed hard one at most one", () => {
    expect(nextLevel(6, 2, "endurance", { completion: 0.4 })).toBe(5.5);
    expect(nextLevel(6, 2, "threshold", { score: 30 })).toBe(5);
  });

  it("easy rides carry a power cap; rides with efforts in them don't", () => {
    expect(powerCap(buildSession("z2-endurance", { minutes: 90 }), "endurance", 300)).toBe(230);
    expect(powerCap(buildSession("threshold-3x12", {}), "threshold", 300)).toBeNull();
  });

  it("an easy ride ridden longer scores better than one ridden harder for the same load", () => {
    const w = buildSession("z2-endurance", { minutes: 60 });
    const ride = (min: number, watts: number) => analyseRide({ watts: Array.from({ length: min * 60 }, () => watts) }, w, { ftp: 300 }).executionScore!;
    expect(ride(60, 195)).toBeGreaterThanOrEqual(95);
    expect(ride(100, 195)).toBeGreaterThanOrEqual(85);
    expect(ride(60, 252)).toBeLessThan(ride(100, 195) - 30);
  });
});

describe("weekly review", () => {
  const sun = addDays(TODAY, 6);
  const base = plan(ctx()).days.flatMap((d) => d.sessions);
  const week = base.filter((s) => s.date <= sun);
  const ridden = (f: number, load = 0.7) => week.map((s) => { const m = summarise(buildSession(s.libraryId, s.params)); return { date: s.date, minutes: m.minutes * f, tss: isKey(s) ? m.tss : m.minutes * f * load }; });
  const run = (rides: { date: string; minutes: number; tss: number }[], c = ctx({ today: sun })) => weeklyReview({ today: sun, planned: week, rides, scores: {}, levels: [], ahead: base.filter((s) => s.date >= sun), ctx: c });
  it("a full week needs no change", () => {
    const r = run(ridden(1));
    expect(r.headline).toBe("A good week, done as planned");
    expect(r.suggestion).toBeUndefined();
  });
  it("names easy rides ridden too hard", () => expect(run(ridden(1, 1.2)).headline).toBe("Your easy rides were too hard"));
  it("doesn't judge a week off", () => {
    const r = run([], ctx({ today: sun, healthFlags: [{ kind: "injured", startedAt: TODAY }] }));
    expect(r.headline).toBe("A week for recovering");
    expect(r.suggestion).toBeUndefined();
  });
});
