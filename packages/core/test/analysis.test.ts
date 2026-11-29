import { describe, expect, it } from "vitest";
import { analyseRide, decoupling, workSteps } from "../src/analysis";
import { buildSession, LIBRARY } from "../src/library";
import { durationS } from "../src/workout";

const FTP = 390;
const plan = buildSession("threshold-4x8"); // reps at 103-106% = 402-413 W

/** Ride the plan exactly, with each work rep at the given watts. */
function ridePlan(repWatts: number[], easy = 180) {
  const watts: number[] = [];
  const laps: { startS: number; endS: number }[] = [];
  let rep = 0;
  for (const b of plan.blocks) {
    const work = !/warm|cool/i.test(b.title ?? "");
    for (let r = 0; r < b.repeat; r++) {
      for (const s of b.steps) {
        const isWork = work && (s.lowPct + s.highPct) / 2 >= 76 && s.durationS >= 8;
        const w = isWork ? repWatts[rep++] ?? easy : easy;
        if (isWork) laps.push({ startS: watts.length, endS: watts.length + s.durationS });
        for (let i = 0; i < s.durationS; i++) watts.push(w);
      }
    }
  }
  return { watts, laps };
}

describe("analyseRide", () => {
  it("finds the four 8-minute reps of a 4 × 8", () => {
    expect(workSteps(plan)).toHaveLength(4);
  });

  it("scores a well-executed session highly using laps", () => {
    const f = analyseRide(ridePlan([410, 408, 407, 406]), plan, { ftp: FTP });
    expect(f.reps).toHaveLength(4);
    expect(f.reps.every((r) => r.inRange && r.matchedBy === "lap")).toBe(true);
    expect(f.executionScore).toBeGreaterThanOrEqual(95);
    expect(f.flags).toEqual([]);
  });

  it("marks a faded last rep out of range", () => {
    const f = analyseRide(ridePlan([412, 409, 404, 380]), plan, { ftp: FTP });
    expect(f.reps.map((r) => r.inRange)).toEqual([true, true, true, false]);
    expect(f.sessionScore).toBeLessThan(9.5);
    expect(f.sessionScore).toBeGreaterThan(8);
  });

  it("auto-matches reps when no laps were pressed", () => {
    const { watts } = ridePlan([410, 408, 407, 406]);
    const f = analyseRide({ watts }, plan, { ftp: FTP });
    expect(f.reps).toHaveLength(4);
    expect(f.flags).toContain("auto_matched");
    expect(f.reps.map((r) => r.avgW)).toEqual([410, 408, 407, 406]);
  });

  it("handles a dead power meter: no score, no bests", () => {
    const f = analyseRide({ watts: new Array(durationS(plan)).fill(0) }, plan, { ftp: FTP });
    expect(f.flags).toContain("no_power");
    expect(f.executionScore).toBeUndefined();
    expect(f.bests).toEqual({});
  });

  it("clips power spikes and excludes impossible bests", () => {
    const ride = ridePlan([410, 408, 407, 406]);
    ride.watts[100] = 3000;
    const f = analyseRide(ride, plan, { ftp: FTP, allTimeBests: { 480: 380 } });
    expect(f.flags).toContain("power_spike");
    expect(f.bests[480]).toBeUndefined(); // 410 W is more than 5% above the 380 W best
    expect(f.bests[300]).toBe(410);
    expect(f.bests[5]).toBeLessThan(2500);
  });

  it("flags implausible heart rate", () => {
    const ride = ridePlan([410, 408, 407, 406]);
    const f = analyseRide({ ...ride, heartrate: ride.watts.map(() => 210) }, plan, { ftp: FTP, maxHr: 195 });
    expect(f.flags).toContain("hr_implausible");
  });

  it("marks missing reps as incomplete", () => {
    const f = analyseRide(ridePlan([410, 408, 150, 150]), plan, { ftp: FTP });
    expect(f.flags).toContain("incomplete");
    expect(f.reps.length).toBe(2);
  });

  it("reports decoupling for a steady ride", () => {
    const watts = new Array(3600).fill(230);
    const hr = [...new Array(1800).fill(140), ...new Array(1800).fill(147)];
    expect(decoupling(watts, hr)).toBeCloseTo(4.8, 1);
    const f = analyseRide({ watts, heartrate: hr }, buildSession("z2-endurance", { minutes: 60 }), { ftp: FTP });
    expect(f.decouplingPct).toBeCloseTo(4.8, 1);
    expect(f.sessionScore).toBe(10); // steady endurance for the planned time: on plan
    expect(f.scoreParts?.efforts).toBeUndefined();
  });
});

describe("session score and effort matching (29 Nov regression)", () => {
  const easy = (min: number, w = 230) => new Array(min * 60).fill(w);
  const sprint = (w = 1000) => new Array(10).fill(w);
  const touches = buildSession("z2-sprint-touches", { minutes: 180 });

  it("finds sprints done anywhere in the ride, not on the file's clock", () => {
    // Sprints after 1 h 40, with easy riding between, as ridden on 29 Nov.
    const watts = [...easy(100), ...sprint(), ...easy(6), ...sprint(), ...easy(30), ...sprint(), ...easy(40), ...sprint(), ...easy(15), ...sprint(), ...easy(20), ...sprint(), ...easy(20)];
    const f = analyseRide({ watts }, touches, { ftp: FTP });
    expect(f.reps).toHaveLength(6);
    expect(f.reps.every((r) => r.inRange)).toBe(true);
    expect(f.sessionScore).toBeGreaterThanOrEqual(9);
  });

  it("a ride much harder and longer than an endurance plan scores lower, with the reason", () => {
    const watts = [...easy(60), ...easy(55, 340), ...sprint(), ...easy(5), ...sprint(), ...easy(5), ...sprint(), ...easy(5), ...sprint(), ...easy(5), ...sprint(), ...easy(100)];
    const f = analyseRide({ watts }, touches, { ftp: FTP });
    expect(f.sessionScore).toBeLessThan(8.5);
    expect(f.scoreNote).toMatch(/harder than planned/);
    expect(f.scoreNote).toMatch(/5 of 6 efforts/);
  });

  it("missed efforts on a key session cost most; coasting never costs anything", () => {
    const plan4x8 = buildSession("threshold-4x8", { reps: 4 });
    const withCoasting = (reps: number) => [...easy(20), ...Array.from({ length: reps }, () => [...new Array(480).fill(405), ...new Array(240).fill(0)]).flat(), ...easy(20)];
    const all = analyseRide({ watts: withCoasting(4) }, plan4x8, { ftp: FTP });
    const half = analyseRide({ watts: withCoasting(2) }, plan4x8, { ftp: FTP });
    expect(all.sessionScore).toBeGreaterThanOrEqual(8.5);
    expect(half.sessionScore).toBeLessThan(6.5);
  });

  it("no plan, no power or an empty file: no score, no crash", () => {
    expect(analyseRide({ watts: easy(60) }, null, { ftp: FTP }).sessionScore).toBeUndefined();
    expect(analyseRide({ watts: [] }, touches, { ftp: FTP }).sessionScore).toBeUndefined();
    expect(analyseRide({ watts: new Array(600).fill(0) }, touches, { ftp: FTP }).sessionScore).toBeUndefined();
    const short = analyseRide({ watts: easy(5) }, buildSession("threshold-2x20", {}), { ftp: FTP });
    expect(short.sessionScore).toBeLessThan(3); // 5 minutes of a 2 x 20: little done
  });
});

describe("session score: code review regressions", () => {
  const exact = (id: string, params: Record<string, number> = {}) => {
    const out: number[] = [];
    for (const b of buildSession(id, params).blocks) for (let r = 0; r < b.repeat; r++) for (const s of b.steps) for (let i = 0; i < s.durationS; i++) out.push(Math.round((((s.lowPct + s.highPct) / 2) * FTP) / 100));
    return out;
  };
  for (const e of LIBRARY.filter((x) => x.energySystem !== "test")) {
    it(`${e.id} ridden exactly as planned scores at least 8.5`, () => {
      const f = analyseRide({ watts: exact(e.id) }, buildSession(e.id, {}), { ftp: FTP }, { isKey: e.isKey });
      expect(f.sessionScore, `${f.scoreNote} ${JSON.stringify(f.scoreParts)}`).toBeGreaterThanOrEqual(8.5);
    });
  }

  it("a key sprint session with no sprints fails (below 6)", () => {
    const watts = new Array(72 * 60).fill(240);
    const f = analyseRide({ watts }, buildSession("sprints-short", {}), { ftp: FTP }, { isKey: true });
    expect(f.sessionScore).toBeLessThan(6);
  });

  it("ten minutes of a three-hour endurance day scores low", () => {
    const f = analyseRide({ watts: new Array(600).fill(250) }, buildSession("long-ride", { minutes: 180 }), { ftp: FTP });
    expect(f.sessionScore).toBeLessThan(2);
    expect(f.scoreNote).toMatch(/of 180 planned minutes/);
  });

  it("normal outdoor variability isn't 'harder than planned'", () => {
    // 2 h at 65% FTP average with second-by-second noise (rises, junctions).
    const watts = Array.from({ length: 7200 }, (_, i) => Math.max(0, Math.round(254 + 120 * Math.sin(i / 7) + (i % 13) * 6 - 36)));
    const f = analyseRide({ watts }, buildSession("z2-endurance", { minutes: 120 }), { ftp: FTP });
    expect(f.sessionScore).toBeGreaterThanOrEqual(8.5); // was 7.1 on raw 1 s power
  });

  it("a hard climb before a tempo session doesn't steal a tempo rep", () => {
    const plan = buildSession("tempo", { reps: 2, rep_min: 10 });
    const exactTempo = exact("tempo", { reps: 2, rep_min: 10 });
    const watts = [...new Array(600).fill(FTP), ...exactTempo];
    const f = analyseRide({ watts }, plan, { ftp: FTP });
    expect(f.reps.every((r) => r.inRange)).toBe(true);
  });

  it("ordinary surges don't earn sprint credit", () => {
    const watts = Array.from({ length: 72 * 60 }, (_, i) => (i % 600 < 10 ? Math.round(FTP * 1.1) : 230));
    const f = analyseRide({ watts }, buildSession("sprints-short", {}), { ftp: FTP }, { isKey: true });
    expect(f.scoreParts?.efforts).toBe(0);
  });
});
