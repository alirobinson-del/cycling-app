import { describe, expect, it } from "vitest";
import { analyseRide, decoupling, workSteps } from "../src/analysis";
import { buildSession } from "../src/library";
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
    expect(f.executionScore).toBeLessThan(90);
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
    expect(f.executionScore).toBeUndefined();
  });
});
