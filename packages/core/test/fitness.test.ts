import { describe, expect, it } from "vitest";
import { durabilityOf } from "../src/analysis";
import { estimateFitness, fitCriticalPower } from "../src/fitness";

// A rider with CP 400 W and W′ 20 kJ: P(t) = CP + W′/t.
const curve = (cp: number, wp: number, secs = [180, 300, 600, 720, 1200]) => Object.fromEntries(secs.map((s) => [s, Math.round(cp + wp / s)]));

describe("fitness model", () => {
  it("fits CP and W′ from 3-20 minute bests", () => {
    const f = fitCriticalPower(curve(400, 20000))!;
    expect(Math.abs(f.cp - 400)).toBeLessThanOrEqual(1);
    expect(Math.abs(f.wPrime - 20000)).toBeLessThan(300);
  });

  it("rejects efforts that weren't all-out (W′ out of range) or too few points", () => {
    expect(fitCriticalPower({ 180: 300, 300: 300, 1200: 300 })).toBeNull(); // flat: W′ 0
    expect(fitCriticalPower({ 300: 420, 1200: 380 })).toBeNull();
  });

  it("goes up on fresh evidence", () => {
    const f = estimateFitness({ today: "2026-12-10", ftp: 370, curve42: { ...curve(410, 20000), 1200: 410 } });
    expect(f.direction).toBe("up");
    expect(f.suggest).toBe(Math.max(Math.round(410 * 0.95), Math.round((f.cp ?? 0) * 0.95)));
  });

  it("goes down only when key sessions are failing too, and never on a red day", () => {
    const keys = [
      { date: "2026-11-20", system: "threshold", score: 55 },
      { date: "2026-11-27", system: "vo2", score: 90 },
      { date: "2026-12-03", system: "threshold", rpe: 9.5, expectedRpe: 7 },
      { date: "2026-12-08", system: "threshold", score: 62 },
    ];
    const low = { 1200: 360, 300: 410 };
    expect(estimateFitness({ today: "2026-12-10", ftp: 390, curve42: low }).direction).toBe("hold"); // low numbers alone: no
    const down = estimateFitness({ today: "2026-12-10", ftp: 390, curve42: low, keys });
    expect(down.direction).toBe("down");
    expect(down.suggest).toBe(371); // floor of a 5% step (95% of 360 is 342)
    expect(estimateFitness({ today: "2026-12-10", ftp: 390, curve42: low, keys, readiness: "red" }).direction).toBe("hold");
  });

  it("says stale when nothing near maximal was ridden, and reports no CP from steady riding", () => {
    expect(estimateFitness({ today: "2026-12-10", ftp: 390, curve42: { 1200: 280 } }).direction).toBe("stale");
    const winter = estimateFitness({ today: "2026-12-10", ftp: 370, curve42: curve(268, 28000) });
    expect(winter).toMatchObject({ direction: "stale", cp: null, wPrime: null });
    // The 90-day curve stands in when it holds real efforts.
    expect(estimateFitness({ today: "2026-12-10", ftp: 370, curve42: curve(268, 28000), curve90: curve(385, 22000) }).cp).toBe(385);
  });

  it("durability: best efforts after ~1.5 h at FTP worth of work", () => {
    const ftp = 300;
    const watts = [...new Array(5400).fill(300), ...new Array(1200).fill(280)]; // 1620 kJ, then 20 min at 280
    const d = durabilityOf(watts, ftp)!;
    expect(d.afterKj).toBe(1620);
    expect(d.best20).toBe(280);
    expect(durabilityOf(new Array(3600).fill(200), ftp)).toBeNull();
    const f = estimateFitness({ today: "2026-12-10", ftp: 300, curve42: { 1200: 310, 300: 360 }, durability: [{ date: "2026-12-06", ...d }] });
    expect(f.durability).toMatchObject({ pct: 90, over: 20, watts: 280 });
  });
});
