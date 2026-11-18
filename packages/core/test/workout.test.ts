import { describe, expect, it } from "vitest";
import { compile, compileChecked, durationS, estimateTss, parse, WorkoutError } from "../src/workout";
import type { Workout } from "../src/types";

const fourByEight: Workout = {
  name: "4x8",
  blocks: [
    { title: "Warm up", repeat: 1, steps: [{ durationS: 900, lowPct: 50, highPct: 70 }] },
    { title: "Threshold", repeat: 4, steps: [{ durationS: 480, lowPct: 103, highPct: 106, cue: "Press lap" }, { durationS: 240, lowPct: 50, highPct: 60 }] },
    { title: "Cool down", repeat: 1, steps: [{ durationS: 600, lowPct: 45, highPct: 55 }] },
  ],
};

describe("compile", () => {
  it("emits Intervals.icu text with repeats, ranges and cues", () => {
    expect(compile(fourByEight)).toBe(
      ["Warm up", "- 15m 50-70%", "", "Threshold", "4x", "- Press lap 8m 103-106%", "- 4m 50-60%", "", "Cool down", "- 10m 45-55%", ""].join("\n"),
    );
  });

  it("formats mixed durations", () => {
    const w: Workout = { name: "x", blocks: [{ repeat: 1, steps: [{ durationS: 3930, lowPct: 60, highPct: 60 }, { durationS: 30, lowPct: 120, highPct: 120 }] }] };
    expect(compile(w)).toBe("- 1h5m30s 60%\n- 30s 120%\n");
  });

  it.each([
    ["zero duration", { durationS: 0, lowPct: 50, highPct: 60 }],
    ["inverted range", { durationS: 60, lowPct: 80, highPct: 70 }],
    ["over 200%", { durationS: 60, lowPct: 150, highPct: 250 }],
    ["cue that looks like a step", { durationS: 60, lowPct: 50, highPct: 60, cue: "do 5m hard" }],
  ])("rejects %s", (_n, step) => {
    expect(() => compile({ name: "bad", blocks: [{ repeat: 1, steps: [step] }] })).toThrow(WorkoutError);
  });
});

describe("parse", () => {
  it("round-trips the compiler output exactly", () => {
    const back = parse(compile(fourByEight), "4x8");
    expect(back).toEqual(fourByEight);
  });

  it("errors on any line it does not understand instead of dropping it", () => {
    expect(() => parse("- 10m ramp 50-70%\n")).toThrow(WorkoutError);
    expect(() => parse("- 10m 250W\n")).toThrow(WorkoutError);
  });
});

describe("load and duration", () => {
  it("computes duration including repeats", () => {
    expect(durationS(fourByEight)).toBe(900 + 4 * 720 + 600);
  });

  it("estimates TSS: one hour at 100% is 100", () => {
    expect(estimateTss({ name: "h", blocks: [{ repeat: 1, steps: [{ durationS: 3600, lowPct: 100, highPct: 100 }] }] })).toBeCloseTo(100);
  });

  it("compileChecked passes a valid workout", () => {
    expect(compileChecked(fourByEight)).toContain("4x");
  });
});
