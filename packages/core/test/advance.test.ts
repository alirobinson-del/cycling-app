import { describe, expect, it } from "vitest";
import { addDays, advanceOptions, advanceTo, buildSkeleton, closestOption, type HealthFlag, returnRamp, shiftCadence, stageOn, unrecordedDays, unrecordedFitness, weekStart, withRampFrom } from "../src";

const MON = "2026-11-30";
const TODAY = addDays(MON, 10); // Thursday of week 2
const sk = buildSkeleton({ goal: "ftp", start: MON, hours: 11 });
const off = (days: number): HealthFlag[] => [{ kind: "injured", startedAt: addDays(TODAY, -days), clearedAt: TODAY }];

describe("moving ahead", () => {
  it("offers the later weeks of a return, then the block, and nothing while off", () => {
    const o = advanceOptions(off(20), sk, TODAY, false).map((x) => x.id);
    expect(o.slice(0, 4)).toEqual(["stage:1", "stage:2", "week:0", "week:1"]);
    expect(o.at(-1)).toBe(`week:${sk.length - 2}`);
    expect(advanceOptions([], sk, TODAY, false)[0]!.id).toBe("week:1");
    expect(advanceOptions([{ kind: "ill", startedAt: TODAY }], sk, TODAY, false)).toEqual([]);
  });

  it("never offers to move the weeks of a block that counts back from a race", () => {
    expect(advanceOptions([], sk, TODAY, true)).toEqual([]);
    expect(advanceOptions(off(20), sk, TODAY, true).map((x) => x.id)).toEqual(["stage:1", "stage:2", "week:0"]);
  });

  it("lands on the first day of the chosen week, and can be put back", () => {
    const flags = off(20);
    const ramp = (id: string) => returnRamp(withRampFrom(flags, advanceTo(id, flags, TODAY).rampFrom!), TODAY);
    expect(stageOn(ramp("stage:2"), TODAY)).toBe(2);
    expect(ramp("stage:2")!.until).toBe(addDays(TODAY, 6));
    expect(ramp("stage:2")!.daysOff).toBe(20);
    expect(ramp("week:0")).toBeNull();
    expect(withRampFrom(withRampFrom(flags, MON), null)).toEqual(flags);
    const moved = buildSkeleton({ goal: "ftp", start: addDays(MON, -7 * advanceTo("week:3", flags, TODAY).weeks), hours: 11 });
    expect(moved.find((w) => w.start === weekStart(TODAY))!.weekNo).toBe(5);
  });

  it("leaves an earlier spell's return alone", () => {
    const old: HealthFlag = { kind: "ill", startedAt: "2026-10-01", clearedAt: "2026-10-10", rampFrom: "2026-10-03" };
    expect(withRampFrom([old, ...off(20)], MON)).toEqual([old, { ...off(20)[0], rampFrom: MON }]);
  });

  it("points at the furthest week the rider's real hours support", () => {
    const o = advanceOptions(off(20), sk, TODAY, false);
    expect(closestOption(o, 2)).toBeNull();
    expect(closestOption(o, o[0]!.hours)!.id).toBe("stage:1");
    expect(closestOption(o, 20)!.id).toBe("week:0");
  });

  it("fills only empty riding days with unrecorded hours, and adds them to fitness", () => {
    const u = [{ from: addDays(TODAY, -14), to: addDays(TODAY, -1), hoursAWeek: 6 }];
    const notMonday = (d: string) => weekStart(d) !== d;
    const days = unrecordedDays(u, TODAY, notMonday, () => false);
    expect([...days.values()].reduce((t, d) => t + d.minutes, 0)).toBeCloseTo(12 * 60, 5);
    expect([...days.keys()].every((d) => notMonday(d) && d < TODAY)).toBe(true);
    const ridden = addDays(TODAY, -2);
    expect(unrecordedDays(u, TODAY, notMonday, (d) => d === ridden).has(ridden)).toBe(false);
    // Overlapping claims never stack on one day.
    expect(unrecordedDays([...u, ...u], TODAY, notMonday, () => false)).toEqual(days);
    const f = unrecordedFitness(days, TODAY);
    expect(f.atl).toBeGreaterThan(f.ctl);
    expect(f.ctl).toBeGreaterThan(5);
    expect(unrecordedFitness(new Map(), TODAY)).toEqual({ ctl: 0, atl: 0 });
  });

  it("moves cadence decisions with their block", () => {
    const c = { blockStart: MON, runs: { 0: 5 }, triggered: [] };
    expect(shiftCadence(c, 2)).toEqual({ ...c, blockStart: addDays(MON, -14) });
    expect(shiftCadence(shiftCadence(c, 2), -2)).toEqual(c);
  });
});
