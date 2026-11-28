import { describe, expect, it } from "vitest";
import { buildSession, LIBRARY, LIBRARY_BY_ID, ParamError, resolveParams, sessionTitle } from "../src/library";
import { compileChecked, durationS, estimateTss } from "../src/workout";

describe("session library", () => {
  it("has unique ids and valid variant links", () => {
    expect(new Set(LIBRARY.map((e) => e.id)).size).toBe(LIBRARY.length);
    for (const e of LIBRARY) for (const v of Object.values(e.variants)) expect(LIBRARY_BY_ID[v!], `${e.id} -> ${v}`).toBeDefined();
  });

  it("every entry cites a source and defaults sit inside their ranges", () => {
    for (const e of LIBRARY) {
      expect(e.source.length).toBeGreaterThan(5);
      for (const s of Object.values(e.params)) expect(s.default >= s.min && s.default <= s.max).toBe(true);
    }
  });

  // Every entry must compile and round-trip at min, default and max parameters.
  for (const e of LIBRARY) {
    for (const which of ["min", "default", "max"] as const) {
      it(`${e.id} compiles at ${which} params`, () => {
        const params = Object.fromEntries(Object.entries(e.params).map(([k, s]) => [k, s[which]]));
        const w = buildSession(e.id, params);
        expect(compileChecked(w).length).toBeGreaterThan(0);
        expect(durationS(w)).toBeGreaterThan(0);
        expect(estimateTss(w)).toBeGreaterThan(0);
      });
    }
  }

  it("rejects parameters outside the range and unknown parameters", () => {
    const e = LIBRARY_BY_ID["threshold-4x8"]!;
    expect(() => resolveParams(e, { reps: 9 })).toThrow(ParamError);
    expect(() => resolveParams(e, { sprints: 3 })).toThrow(ParamError);
    expect(() => buildSession("made-up")).toThrow(ParamError);
  });

  it("4 × 8 default is 1:18 and threshold-heavy", () => {
    const w = buildSession("threshold-4x8");
    expect(durationS(w) / 60).toBeCloseTo(15 + 5 + 4 * 12 + 10, 0);
    expect(estimateTss(w)).toBeGreaterThan(80);
  });
});

describe("session titles", () => {
  it("names match the actual sets and reps", () => {
    expect(sessionTitle("threshold-5x6", { reps: 4 })).toBe("Threshold 4 × 6");
    expect(sessionTitle("threshold-3x12", { reps: 2, rep_min: 10 })).toBe("Threshold 2 × 10");
    expect(sessionTitle("vo2-6x3", { reps: 5 })).toBe("VO2 5 × 3");
    expect(sessionTitle("threshold-4x8")).toBe("Threshold 4 × 8");
    expect(sessionTitle("z2-endurance", { minutes: 150 })).toBe("Endurance");
  });
});
