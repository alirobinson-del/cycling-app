import { describe, expect, it } from "vitest";
import { alternativesFor, rideMenu } from "../src/alternatives";
import { DEFAULT_LEVELS } from "../src/progression";
import { validate } from "../src/validator";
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

describe("rideMenu (Edit day: every ride, grouped)", () => {
  const day = addDays(TODAY, 2);
  const menu = rideMenu({ date: day, minutes: 90, plan, ctx, ftp: 390, levels: DEFAULT_LEVELS, weekType: "base" });
  const items = menu.flatMap((g) => g.items);

  it("lists the whole library in groups, with the planned ride marked", () => {
    expect(menu.map((g) => g.id)).toEqual(["recovery", "endurance", "tempo", "threshold", "vo2", "anaerobic"]);
    expect(items.length).toBeGreaterThan(40);
    expect(items.filter((i) => i.current).map((i) => i.libraryId)).toEqual(["z2-endurance"]);
  });

  it("everything offered can be saved, and what can't says why", () => {
    for (const i of items.filter((x) => !x.blocked && !x.current)) {
      expect(i.minutes).toBeLessThanOrEqual(90);
      const others = plan.filter((s) => s.date !== day);
      expect(validate([...others, { date: day, slot: "morning", libraryId: i.libraryId, params: i.params }], { ...ctx, availability: { ...ctx.availability, [day]: 90 } }).ok).toBe(true);
    }
    // The day after the threshold session: key sessions are blocked, in plain words.
    expect(items.find((i) => i.libraryId === "vo2-5x4")?.blocked).toBe("Hard session the day before or after");
    expect(items.some((i) => i.blocked?.startsWith("Needs "))).toBe(true);
  });

  it("time-based rides fill the time you have", () => {
    expect(items.find((i) => i.libraryId === "z2-endurance" && !i.current)).toBeUndefined(); // the planned one stands for it
    const menu2 = rideMenu({ date: addDays(TODAY, 3), minutes: 90, plan, ctx, ftp: 390, levels: DEFAULT_LEVELS, weekType: "base" });
    expect(menu2.flatMap((g) => g.items).find((i) => i.libraryId === "z2-endurance")!.minutes).toBe(90);
  });
});

describe("sameParams", () => {
  it("ignores key order (the database reorders JSON keys)", async () => {
    const { sameParams } = await import("../src/library");
    expect(sameParams({ reps: 2, rep_min: 10 }, { rep_min: 10, reps: 2 })).toBe(true);
    expect(sameParams({ reps: 2 }, { reps: 3 })).toBe(false);
    expect(sameParams({ reps: 2 }, { reps: 2, extend_min: 30 })).toBe(false);
  });
});
