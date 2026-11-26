import { describe, expect, it } from "vitest";
import { alternativesFor } from "../src/alternatives";
import { addDays, range } from "../src/dates";
import { buildSkeleton } from "../src/skeleton";
import type { PlannedSessionInput, ValidationContext } from "../src/validator";

const TODAY = "2026-11-30";
const sk = buildSkeleton({ goal: "ftp", start: TODAY, hours: 11 });
const T = [75, 90, 90, 90, 60, 240, 180];
const ctx: ValidationContext = { today: TODAY, skeleton: sk, availability: Object.fromEntries(range(TODAY, 30).map((d, i) => [d, T[i % 7]!])), gymDays: [], events: [], healthFlags: [], history: [], ctl: 60, atl: 60 };
const plan: PlannedSessionInput[] = [
  { date: addDays(TODAY, 1), slot: "morning", libraryId: "threshold-3x12", params: { reps: 2 } },
  { date: addDays(TODAY, 2), slot: "morning", libraryId: "z2-endurance", params: { minutes: 75 } },
  { date: addDays(TODAY, 5), slot: "morning", libraryId: "long-ride", params: { minutes: 210 } },
];

describe("alternativesFor", () => {
  const alts = alternativesFor(addDays(TODAY, 2), plan, ctx, 390);

  it("offers similar, easier and harder options that fit the day", () => {
    expect(alts.similar.length).toBeGreaterThan(0);
    expect(alts.easier.length).toBeGreaterThan(0);
    for (const a of [...alts.similar, ...alts.easier, ...alts.harder]) expect(a.minutes).toBeLessThanOrEqual(90);
  });

  it("similar options are within 15% of the planned load and the same kind of ride", () => {
    for (const a of alts.similar) {
      expect(a.isKey).toBe(false);
      expect(Math.abs(a.tss - 54) / 54).toBeLessThanOrEqual(0.16);
    }
  });

  it("easier options are supporting rides with less load", () => {
    for (const a of alts.easier) {
      expect(a.isKey).toBe(false);
      expect(a.tss).toBeLessThan(54);
    }
  });

  it("never offers a key session the day after a key session (rule 7 still holds)", () => {
    for (const a of alts.harder) expect(a.isKey).toBe(false);
  });

  it("includes rest as an easier option", () => {
    expect(alts.easier.some((a) => a.libraryId === null)).toBe(true);
  });

  it("offers harder key sessions on a day where they're allowed", () => {
    const sat = alternativesFor(addDays(TODAY, 3), plan, ctx, 390);
    expect(sat.harder.some((a) => a.isKey)).toBe(true);
  });
});
