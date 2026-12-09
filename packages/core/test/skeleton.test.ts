import { describe, expect, it } from "vitest";
import { buildSkeleton, recommendHours, SkeletonError } from "../src/skeleton";

describe("skeleton", () => {
  it("12-week A-race block: five loading weeks, an easier week, then race-specific, taper and race", () => {
    const w = buildSkeleton({ goal: "tt25", start: "2027-02-15", hours: 11, eventDate: "2027-05-08" });
    expect(w).toHaveLength(12);
    expect(w.map((x) => x.type)).toEqual(["build", "build", "build", "build", "build", "recovery", "specialty", "specialty", "specialty", "specialty", "taper", "race"]);
    expect(w[0]!.start).toBe("2027-02-15");
  });

  it("12-week block without an event ends with a recovery week", () => {
    const w = buildSkeleton({ goal: "ftp", start: "2026-11-18", hours: 11 });
    expect(w[0]!.start).toBe("2026-11-16");
    expect(w.at(-1)!.type).toBe("recovery");
    expect(w.map((x) => x.type)).toEqual(["base", "base", "base", "base", "base", "recovery", "build", "build", "build", "build", "build", "recovery"]);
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
    expect(w[5]!.targetHours).toBeLessThan(w[4]!.targetHours * 0.71);
    expect(w[10]!.targetHours).toBeLessThan(w[9]!.targetHours * 0.61);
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
});
