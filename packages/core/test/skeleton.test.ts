import { describe, expect, it } from "vitest";
import { assessReadiness } from "../src/readiness";
import { buildSkeleton, cadencePosition, cadenceRuns, fitToAvailability, loadingRunForAge, recommendHours, SkeletonError } from "../src/skeleton";

describe("skeleton", () => {
  it("12-week A-race block: four loading weeks, an unload, then race-specific at flat load into an 11-day taper", () => {
    const w = buildSkeleton({ goal: "tt25", start: "2027-02-15", hours: 11, eventDate: "2027-05-08" });
    expect(w).toHaveLength(12);
    // Saturday race, 11-day taper: race week holds 5 of those days, the other 6 start on the
    // Tuesday of the last specialty week.
    expect(w.map((x) => x.type)).toEqual(["build", "build", "build", "build", "recovery", "specialty", "specialty", "specialty", "specialty", "specialty", "specialty", "race"]);
    expect(w[10]!.taperFrom).toBe("2027-04-27");
    expect(new Set(w.filter((x) => x.type === "specialty" && !x.taperFrom).map((x) => x.targetHours)).size).toBe(1);
    expect(w[0]!.start).toBe("2027-02-15");
  });

  it("a block without an event is three 4+1 mesocycles: base, build, then a development block", () => {
    const w = buildSkeleton({ goal: "ftp", start: "2026-11-18", hours: 11 });
    expect(w[0]!.start).toBe("2026-11-16");
    expect(w.at(-1)!.type).toBe("recovery");
    expect(w.map((x) => x.type)).toEqual(["base", "base", "base", "base", "recovery", "build", "build", "build", "build", "recovery", "specialty", "specialty", "specialty", "specialty", "recovery"]);
  });

  it("never puts a recovery week straight before the taper", () => {
    for (let weeks = 6; weeks <= 12; weeks++) {
      const event = new Date(Date.UTC(2027, 1, 15 + (weeks - 1) * 7 + 5)).toISOString().slice(0, 10);
      const t = buildSkeleton({ goal: "tt10", start: "2027-02-15", hours: 10, eventDate: event }).map((x) => x.type);
      expect(t.length).toBe(weeks);
      expect(t[t.length - 3]).not.toBe("recovery");
    }
  });

  it("short runway under 6 weeks becomes a sharpen block", () => {
    const t = buildSkeleton({ goal: "tt10", start: "2027-04-12", hours: 10, eventDate: "2027-05-01" }).map((x) => x.type);
    expect(t).toEqual(["specialty", "specialty", "race"]);
  });

  it("recovery and taper weeks carry less volume; loading weeks ramp within 10%", () => {
    const w = buildSkeleton({ goal: "tt25", start: "2027-02-15", hours: 12, eventDate: "2027-05-08" });
    expect(w[4]!.type).toBe("recovery");
    expect(w[4]!.targetHours).toBeLessThan(w[3]!.targetHours * 0.71);
    // The last loading week tapers from Tuesday: six days at 55% of the time.
    expect(w[10]!.targetHours).toBeLessThan(w[9]!.targetHours * 0.65);
    for (let i = 1; i < w.length; i++) {
      if (w[i]!.type !== "recovery" && w[i - 1]!.type !== "recovery" && w[i]!.type !== "taper" && w[i]!.type !== "race") {
        expect(w[i]!.targetHours).toBeLessThanOrEqual(w[i - 1]!.targetHours * 1.1 + 0.01);
      }
    }
  });

  it("rejects events before the start and silly hours", () => {
    expect(() => buildSkeleton({ goal: "tt10", start: "2027-05-10", hours: 10, eventDate: "2027-05-01" })).toThrow(SkeletonError);
    expect(() => buildSkeleton({ goal: "ftp", start: "2027-05-10", hours: 40 })).toThrow(SkeletonError);
  });

  it("recommends hours within the goal range", () => {
    expect(recommendHours("tt50", 9)).toEqual({ low: 12, high: 14, suggested: 12 });
    expect(recommendHours("ftp").suggested).toBeGreaterThanOrEqual(10);
  });

  it("cadence: 4+1 by default, 3:1 for 40-49, 2:1 from 50", () => {
    expect(loadingRunForAge()).toBe(4);
    expect(loadingRunForAge(45)).toBe(3);
    expect(loadingRunForAge(55)).toBe(2);
    const t = buildSkeleton({ goal: "ftp", start: "2027-01-04", hours: 11, loadingRun: 3 }).map((x) => x.type);
    expect(t.slice(0, 4)).toEqual(["base", "base", "base", "recovery"]);
  });

  it("cadence controller: green extends the run to 5, red brings the unload to next week and cuts it", () => {
    const sk = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13 });
    const pos = cadencePosition(sk, "2026-12-09")!;
    expect(pos).toEqual({ blockStart: "2026-11-23", meso: 0, week: 3 });
    const green = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13, ...cadenceRuns(pos, "green", 4) }).map((x) => x.type);
    expect(green.slice(0, 6)).toEqual(["base", "base", "base", "base", "base", "recovery"]);
    const red = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13, ...cadenceRuns(pos, "red", 4) });
    expect(red.slice(0, 4).map((x) => x.type)).toEqual(["base", "base", "base", "recovery"]);
    expect(red[3]!.unload).toBe("triggered");
    // In week 5 of an extended run, amber never turns the current week into an unload.
    expect(cadenceRuns({ meso: 0, week: 5 }, "amber", 4)).toEqual({ runs: { 0: 5 } });
    // Never past the six-week backstop.
    expect(cadenceRuns({ meso: 0, week: 6 }, "green", 6)).toEqual({ runs: { 0: 6 } });
  });

  it("a triggered unload cuts volume; a planned one keeps the hours as easy riding", () => {
    const avail = Object.fromEntries(Array.from({ length: 140 }, (_, i) => [new Date(Date.UTC(2026, 10, 23 + i)).toISOString().slice(0, 10), [75, 90, 75, 90, 90, 180, 180][i % 7]!]));
    const planned = fitToAvailability(buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13 }), avail);
    expect(planned[4]).toMatchObject({ type: "recovery", easyVolume: true, targetHours: 13 });
    const trig = fitToAvailability(buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13, runs: { 0: 3 }, triggered: [0] }), avail);
    expect(trig[3]!.easyVolume).toBeUndefined();
    expect(trig[3]!.targetHours).toBeLessThanOrEqual(13 * 0.6);
  });

  it("long ride capped by the longest slot; the weekend then works back to back", () => {
    const avail = Object.fromEntries(Array.from({ length: 140 }, (_, i) => [new Date(Date.UTC(2026, 10, 23 + i)).toISOString().slice(0, 10), [75, 90, 75, 90, 90, 180, 180][i % 7]!]));
    const w = fitToAvailability(buildSkeleton({ goal: "tt50", start: "2026-11-23", hours: 13 }), avail);
    expect(Math.max(...w.map((x) => x.longRideMin ?? 0))).toBe(180);
    expect(w.some((x) => x.backToBack)).toBe(true);
  });

  it("goal tapers are counted in days back from the race: 14 for the 50-mile TT, 9 for the 10-mile", () => {
    const t50 = buildSkeleton({ goal: "tt50", start: "2027-02-15", hours: 13, eventDate: "2027-06-05" });
    expect(t50.slice(-3).map((x) => x.type)).toEqual(["specialty", "taper", "race"]);
    expect(t50.at(-3)!.taperFrom).toBe("2027-05-22"); // 14 days before Saturday 5 June
    const t10 = buildSkeleton({ goal: "tt10", start: "2027-02-15", hours: 13, eventDate: "2027-06-05" });
    expect(t10.slice(-2).map((x) => x.type)).toEqual(["specialty", "race"]);
    expect(t10.at(-2)!.taperFrom).toBe("2027-05-27"); // 9 days before
    // A Tuesday race: one taper week and the Sunday before it.
    const tue = buildSkeleton({ goal: "ftp", start: "2027-02-15", hours: 11, eventDate: "2027-05-04" });
    expect(tue.slice(-2).map((x) => x.type)).toEqual(["taper", "race"]);
    expect(tue.at(-3)!.taperFrom).toBe("2027-04-25");
    expect(tue.at(-3)!.targetHours).toBeLessThan(tue.at(-4)!.targetHours);
  });

  it("rolled blocks rotate their emphasis: extensive threshold, then VO2, then intensive threshold", async () => {
    const { withRollingBlocks } = await import("../src/skeleton");
    const { keysFor } = await import("../src/goals");
    const first = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 11 });
    const all = withRollingBlocks(first, "ftp", 11, "2028-03-01");
    const byBlock = [...new Set(all.map((w) => w.blockNo))].map((n) => all.find((w) => w.blockNo === n)!.emphasis);
    expect(byBlock.slice(0, 5)).toEqual([undefined, "extensive", "vo2", "intensive", "extensive"]);
    expect(keysFor("ftp", "build", "vo2").map((k) => k.id)).toEqual(["vo2-5x4", "vo2-30-15"]);
    // TT goals keep their race-pace Key B.
    expect(keysFor("tt25", "specialty", "intensive")[1].id).toBe("race-pace-1x40");
    expect(keysFor("ftp", "base", "vo2")).toEqual(keysFor("ftp", "base"));
  });

  it("event blocks run up to 24 weeks", () => {
    expect(buildSkeleton({ goal: "tt25", start: "2027-01-04", hours: 12, eventDate: "2027-06-12" })).toHaveLength(23);
  });
});

describe("readiness", () => {
  const today = "2026-12-09";
  const day = (i: number) => new Date(Date.UTC(2026, 11, 9 - i)).toISOString().slice(0, 10);
  it("green with no warning signs", () => {
    expect(assessReadiness({ today }).state).toBe("green");
  });
  it("says what it rests on: HRV arriving or not, check-ins, sessions", () => {
    const none = assessReadiness({ today });
    expect(none).toMatchObject({ hrvDays: 0, lastHrv: null, wellnessDays: 0, signals: [] });
    const some = assessReadiness({ today, wellness: [{ date: day(1), hrv: 55 }, { date: day(0), soreness: 2, sleepQuality: 1 }] });
    expect(some).toMatchObject({ hrvDays: 1, lastHrv: day(1), wellnessDays: 1, signals: ["wellness"] });
  });
  it("red when HRV sits below its band on 3 of 7 days", () => {
    const wellness = Array.from({ length: 35 }, (_, i) => ({ date: day(i), hrv: i < 7 && i % 2 === 0 ? 40 : 60 + (i % 3) }));
    const r = assessReadiness({ today, wellness });
    expect(r.hrvBaseline).toBe(true);
    expect(r.state).toBe("red");
  });
  it("amber after one hard-feeling key session, red after two", () => {
    expect(assessReadiness({ today, keys: [{ date: day(2), score: 90, rpe: 9.5, expectedRpe: 7 }] }).state).toBe("amber");
    expect(assessReadiness({ today, keys: [{ date: day(5), score: 40 }, { date: day(2), score: 50 }] }).state).toBe("red");
  });
  it("poor wellness on 3 of 7 days is red; sore legs today amber", () => {
    expect(assessReadiness({ today, wellness: [1, 3, 5].map((i) => ({ date: day(i), sleepQuality: 4 })) }).state).toBe("red");
    expect(assessReadiness({ today, wellness: [{ date: today, soreness: 3 }] }).state).toBe("amber");
  });
});

describe("plannedSkeleton", () => {
  it("applies the controller to today's run, in the first block or a rolling one", async () => {
    const { plannedSkeleton } = await import("../src/skeleton");
    const green = plannedSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13 }, "2027-01-31", "2026-12-09", "green").skeleton;
    expect(green.find((w) => w.type === "recovery")!.start).toBe("2026-12-28");
    const none = plannedSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13 }, "2027-01-31", "2026-12-09").skeleton;
    expect(none.find((w) => w.type === "recovery")!.start).toBe("2026-12-21");
    // Today inside the second block (started 2027-03-08 after a 15-week block).
    const later = plannedSkeleton({ goal: "ftp", start: "2026-11-23", hours: 13 }, "2027-05-30", "2027-03-24", "green").skeleton;
    const b2 = later.filter((w) => w.blockNo === 2);
    expect(b2[0]!.start).toBe("2027-03-08");
    expect(b2.findIndex((w) => w.type === "recovery")).toBe(5);
  });

  it("a run extended while green stays extended once the rider is in the extra week, whatever readiness does", async () => {
    const { plannedSkeleton } = await import("../src/skeleton");
    const input = { goal: "ftp" as const, start: "2026-11-23", hours: 13 };
    const wk4 = plannedSkeleton(input, "2027-01-31", "2026-12-16", "green");
    expect(wk4.cadence).toEqual({ blockStart: "2026-11-23", runs: { 0: 5 }, triggered: [] });
    // Week 5 (w/c 21 Dec): amber, then red. Week 5 stays a loading week either way.
    const amber = plannedSkeleton(input, "2027-01-31", "2026-12-22", "amber", wk4.cadence);
    expect(amber.skeleton.find((w) => w.start === "2026-12-21")!.type).toBe("base");
    const red = plannedSkeleton(input, "2027-01-31", "2026-12-22", "red", wk4.cadence);
    expect(red.skeleton.find((w) => w.start === "2026-12-21")!.type).toBe("base");
    expect(red.skeleton.find((w) => w.start === "2026-12-28")).toMatchObject({ type: "recovery", unload: "triggered" });
  });
});
