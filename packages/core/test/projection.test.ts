import { describe, expect, it } from "vitest";
import { buildSkeleton } from "../src/skeleton";
import { blockOf } from "../src/skeleton";
import { calibrate, cleanOutcome, predictDifficulty, projectBlock, projectionOutcome, readinessFor } from "../src/projection";

describe("block projection", () => {
  const sk = buildSkeleton({ goal: "ftp", start: "2026-11-23", hours: 11 });
  const block = blockOf(sk, "2026-11-23");

  it("scales the goal's band by loading weeks left", () => {
    const start = projectBlock({ goal: "ftp", ftp: 370, block, today: "2026-11-23" })!;
    const s = Math.min(1.5, block.length / 12); // a fresh block gets the full band
    expect(start.low).toBe(Math.round(370 * (1 + (2 * s) / 100)));
    expect(start.high).toBe(Math.round(370 * (1 + (5 * s) / 100)));
    const late = projectBlock({ goal: "ftp", ftp: 370, block, today: block.at(-2)!.start })!;
    expect(late.high).toBeLessThan(start.high);
    expect(late.targetDate).toBe(start.targetDate);
  });

  it("shrinks when key sessions are being missed, and is honest for sprint goals", () => {
    const full = projectBlock({ goal: "ftp", ftp: 370, block, today: "2026-11-23", compliance: 0.9 })!;
    const half = projectBlock({ goal: "ftp", ftp: 370, block, today: "2026-11-23", compliance: 0.5 })!;
    expect(half.high - 370).toBeLessThan((full.high - 370) / 2);
    expect(half.basis.at(-1)).toContain("50%");
    expect(projectBlock({ goal: "sprint_crit_road", ftp: 370, block, today: "2026-11-23" })!.low).toBe(370);
  });

  it("scores a logged projection against the outcome", () => {
    expect(projectionOutcome({ low: 377, high: 389, actual: 380 })).toBe("within");
    expect(projectionOutcome({ low: 377, high: 389, actual: 372 })).toBe("below");
  });
});

describe("predicted difficulty", () => {
  it("labels by the gap between session and rider level, worse on a low-readiness day", () => {
    expect(predictDifficulty(4, 6, "threshold").label).toBe("easy");
    expect(predictDifficulty(6, 6, "threshold")).toMatchObject({ label: "steady", expectedRpe: 7, successPct: 88 });
    expect(predictDifficulty(6.8, 6, "threshold").label).toBe("hard");
    expect(predictDifficulty(6, 6, "threshold", "amber").label).toBe("hard");
    expect(predictDifficulty(7.5, 6, "vo2").label).toBe("stretch");
  });

  it("clean outcome and calibration", () => {
    expect(cleanOutcome("threshold", 85, 7)).toBe(true);
    expect(cleanOutcome("threshold", 85, 9.5)).toBe(false);
    expect(cleanOutcome("threshold", 60)).toBe(false);
    expect(cleanOutcome("threshold", null)).toBeNull();
    const c = calibrate([
      { date: "a", system: "threshold", predicted: "steady", successPct: 88, clean: true },
      { date: "b", system: "threshold", predicted: "steady", successPct: 88, clean: true },
      { date: "c", system: "vo2", predicted: "stretch", successPct: 45, clean: false },
      { date: "d", system: "vo2", predicted: "hard", successPct: 70, clean: false },
    ]);
    expect(c.n).toBe(4);
    expect(c.byLabel.find((x) => x.label === "steady")).toMatchObject({ n: 2, actualPct: 100 });
    expect(c.agreePct).toBe(75);
    expect(c.agree).toBe(3);
    expect(c.brier).toBeCloseTo((0.12 ** 2 * 2 + 0.45 ** 2 + 0.7 ** 2) / 4, 3);
  });
});

describe("readinessFor", () => {
  it("counts readiness only on the day it was worked out and the next", () => {
    const r = { state: "amber" as const, at: "2026-12-08" };
    expect(readinessFor("2026-12-08", r)).toBe("amber");
    expect(readinessFor("2026-12-09", r)).toBe("amber");
    expect(readinessFor("2026-12-10", r)).toBeUndefined();
    expect(readinessFor("2026-12-07", r)).toBeUndefined();
    expect(readinessFor("2026-12-08", { state: "amber", at: "2026-12-08T07:00:00Z" })).toBe("amber");
    expect(readinessFor("2026-12-08", { state: "amber" })).toBeUndefined();
  });
});
