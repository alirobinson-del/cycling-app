import { describe, expect, it } from "vitest";
import { LIBRARY, nextLevel, paramsForLevel, sessionLevel, summarise, buildSession, targetLevel } from "../src";

describe("progression levels", () => {
  it("every key session has a level between 1 and 10", () => {
    for (const e of LIBRARY.filter((x) => x.isKey && x.energySystem !== "test")) {
      const l = sessionLevel(e.id);
      expect(l, e.id).not.toBeNull();
      expect(l!.level).toBeGreaterThanOrEqual(1);
      expect(l!.level).toBeLessThanOrEqual(10);
    }
  });

  it("more work means a higher level", () => {
    expect(sessionLevel("threshold-4x8", { reps: 5 })!.level).toBeGreaterThan(sessionLevel("threshold-4x8", { reps: 3 })!.level);
    expect(sessionLevel("vo2-5x4", { reps: 6 })!.level).toBeGreaterThan(sessionLevel("vo2-5x4", { reps: 4 })!.level);
  });

  it("dose is set from the level, volume before intensity, within the time available", () => {
    const lo = paramsForLevel("threshold-4x8", 4)!;
    const hi = paramsForLevel("threshold-4x8", 7.5)!;
    expect(sessionLevel("threshold-4x8", hi)!.level).toBeGreaterThan(sessionLevel("threshold-4x8", lo)!.level);
    expect(Math.abs(sessionLevel("threshold-4x8", lo)!.level - 4)).toBeLessThan(0.8);
    const short = paramsForLevel("threshold-4x8", 9, 60)!;
    expect(summarise(buildSession("threshold-4x8", short)).minutes).toBeLessThanOrEqual(60);
    expect(paramsForLevel("threshold-4x8", 5, 20)).toBeNull();
  });

  it("levels move with outcomes: success up, partial holds, failure or too hard down", () => {
    expect(nextLevel(5, 5.2, "threshold", { score: 92, rpe: 7 })).toBe(5.3);
    expect(nextLevel(5, 5.2, "threshold", { score: 92, rpe: 5 })).toBe(5.5); // felt easy
    // Steps shrink as the level climbs.
    expect(nextLevel(8, 8, "threshold", { score: 92, rpe: 7 }) - 8).toBeLessThan(0.2);
    expect(nextLevel(5, 3, "threshold", { score: 95 })).toBe(5); // too easy to count
    expect(nextLevel(5, 6, "threshold", { score: 70 })).toBe(5); // partly done holds
    expect(nextLevel(5, 5.2, "threshold", { score: 45 })).toBe(4.5);
    expect(nextLevel(5, 5.2, "threshold", { score: 90, rpe: 10 })).toBe(4.5); // nailed it but far too hard
    expect(nextLevel(5, 9, "threshold", { score: 100, rpe: 5 })).toBe(6); // never more than +1
  });

  it("a block of successful sessions raises a level steadily, not to the maximum", () => {
    let lv = 5.5;
    for (let i = 0; i < 12; i++) lv = nextLevel(lv, lv + 0.3, "threshold", { score: 92, rpe: 7 });
    expect(lv).toBeGreaterThan(7);
    expect(lv).toBeLessThan(9);
  });

  it("week type sets the target: stretch in loading weeks, lower in easier weeks", () => {
    expect(targetLevel(5, "build")).toBeCloseTo(5.3);
    expect(targetLevel(5, "base")).toBe(5);
    expect(targetLevel(5, "recovery")).toBe(3.5);
  });
});
