import { describe, expect, it } from "vitest";
import { describeWorkout, profileScores, PURPOSE, zoneFor } from "../src/describe";
import { buildSession, LIBRARY } from "../src/library";

const FTP = 390;

describe("describeWorkout", () => {
  it("endurance says Zone 2 with watts", () => {
    const d = describeWorkout(buildSession("z2-endurance", { minutes: 90 }), FTP);
    expect(d.headline).toBe("90 min steady at 234–281 W (Z2 endurance)");
    expect(d.zone).toBe(2);
  });

  it("4 × 8 gives reps, watts, zone and rest", () => {
    const d = describeWorkout(buildSession("threshold-4x8"), FTP);
    expect(d.headline).toBe("4 × 8 min at 402–413 W (Z4 threshold), 4 min easy between");
    expect(d.lines[0]).toMatch(/^Warm up 20 min/);
    expect(d.lines.at(-1)).toBe("Cool down 10 min");
  });

  it("30/15s collapse into sets", () => {
    const d = describeWorkout(buildSession("vo2-30-15"), FTP);
    expect(d.headline).toBe("3 sets of 13 × 30 s at 456–480 W (Z5 VO2max), 15 s easy between, then 3 min easy between sets");
  });

  it("sprints read as all out with rest", () => {
    const d = describeWorkout(buildSession("sprints-30s"), FTP);
    expect(d.headline).toBe("4 × 30 s all out (546 W+) (Z7 sprint), 5 min easy between");
  });

  it("describes every library session without throwing", () => {
    for (const e of LIBRARY) expect(describeWorkout(buildSession(e.id), FTP).headline.length).toBeGreaterThan(5);
  });

  it("zones follow Coggan", () => {
    expect(zoneFor(65).z).toBe(2);
    expect(zoneFor(100).z).toBe(4);
    expect(zoneFor(200).z).toBe(7);
  });
});

describe("profileScores", () => {
  it("places W/kg between untrained (0) and world class (100)", () => {
    const s = profileScores({ 5: 1262, 300: 396, 3600: null }, 90);
    expect(s[5]).toBeCloseTo(27.8, 0);
    expect(s[300]).toBeCloseTo(39.3, 0);
    expect(s[3600]).toBeNull();
  });
});

describe("session purposes", () => {
  it("every library session has a short tag and an explanation", () => {
    for (const e of LIBRARY) {
      expect(PURPOSE[e.id]?.short, e.id).toBeTruthy();
      expect(PURPOSE[e.id]!.short.length, e.id).toBeLessThanOrEqual(32);
      expect(PURPOSE[e.id]?.why, e.id).toBeTruthy();
    }
  });
});
