import { describe, expect, it } from "vitest";
import { range } from "../src/dates";
import { crossTrainingLoad, expandPatterns, kindOfSport, patternOn, syncedLegLoad, type TrainingPattern } from "../src/other";
import { legLoadOf } from "../src/types";

const MON = "2026-12-14";

describe("non-bike training", () => {
  it("a routine applies on its weekday, inside its season only", () => {
    const winter: TrainingPattern = { weekday: 0, kind: "strength", legLoad: "heavy", time: "evening", until: "2027-02-28" };
    const spring: TrainingPattern = { weekday: 0, kind: "strength", legLoad: "moderate", time: "evening", from: "2027-03-01" };
    expect(patternOn(winter, MON)).toBe(true);
    expect(patternOn(winter, "2027-03-01")).toBe(false);
    expect(patternOn(spring, "2027-03-01")).toBe(true);
    const days = expandPatterns([winter, spring], range("2027-02-22", 14));
    expect(days.map((d) => [d.date, d.legLoad])).toEqual([["2027-02-22", "heavy"], ["2027-03-01", "moderate"]]);
  });

  it("one-off dates, and kinds carried through to the leg-load rules", () => {
    const days = expandPatterns([{ date: "2026-12-17", kind: "run", legLoad: "moderate", time: "morning", minutes: 40 }], range(MON, 7));
    expect(days).toHaveLength(1);
    expect(days[0]).toMatchObject({ date: "2026-12-17", type: "other", kind: "run", minutes: 40 });
    expect(legLoadOf(days[0]!)).toBe("moderate");
    // Rows from before leg load existed keep their meaning.
    expect(legLoadOf({ type: "heavy_legs" })).toBe("heavy");
    expect(legLoadOf({ type: "upper_body" })).toBe("light");
  });

  it("synced sessions: sport, leg load and load", () => {
    expect(kindOfSport("VirtualRide")).toBeNull();
    expect(kindOfSport("WeightTraining")).toBe("strength");
    expect(kindOfSport("TrailRun")).toBe("run");
    expect(syncedLegLoad("strength", 60, undefined, "heavy")).toBe("heavy"); // the planned heavy-legs day
    expect(syncedLegLoad("strength", 60, undefined)).toBe("moderate"); // unplanned
    expect(syncedLegLoad("strength", 60, 6, "heavy", "light")).toBe("light"); // the rider's tag wins
    expect(syncedLegLoad("run", 90, 5)).toBe("heavy");
    expect(syncedLegLoad("run", 30, 4)).toBe("moderate");
    expect(syncedLegLoad("swim", 45, 7)).toBe("light");
    expect(crossTrainingLoad(60, 6)).toBe(60);
    expect(crossTrainingLoad(60, 6, 35)).toBe(35);
  });
});
