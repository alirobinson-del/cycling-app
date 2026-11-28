import { describe, expect, it } from "vitest";
import { addDays, buildSession, buildSkeleton, DEFAULT_LEVELS, fitDay, LIBRARY_BY_ID, type PlannedSessionInput, range, sessionLevel, summarise } from "../src";

const TODAY = "2026-11-30";
const sk = buildSkeleton({ goal: "ftp", start: TODAY, hours: 11 });
const T = [75, 90, 90, 90, 60, 240, 180];
const ctx = { today: TODAY, skeleton: sk, availability: Object.fromEntries(range(sk[0]!.start, 90).map((d, i) => [d, T[i % 7]!])), gymDays: [], events: [], healthFlags: [], history: [], ctl: 60, atl: 60 };
const tue = addDays(TODAY, 1);
const key: PlannedSessionInput = { date: tue, slot: "morning", libraryId: "threshold-4x8", params: {} };
const others: PlannedSessionInput[] = [{ date: addDays(TODAY, 3), slot: "morning" as const, libraryId: "vo2-30-15", params: {} }, { date: addDays(TODAY, 5), slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 150 } }];
const base = { date: tue, current: key, others, ctx, levels: DEFAULT_LEVELS, weekType: "build" as const };

describe("edit day: fit a workout to the time", () => {
  it("a key day with plenty of time keeps the session at the rider's level", () => {
    const f = fitDay({ ...base, minutes: 90 });
    expect(f.libraryId).toBe("threshold-4x8");
    expect(f.minutes).toBeLessThanOrEqual(90);
    expect(Math.abs(sessionLevel(f.libraryId!, f.params)!.level - 5.8)).toBeLessThan(0.8);
  });
  it("less time: still a threshold session, shorter", () => {
    const f = fitDay({ ...base, minutes: 50 });
    expect(f.libraryId).not.toBeNull();
    expect(LIBRARY_BY_ID[f.libraryId!]!.energySystem).toMatch(/threshold|race_pace/);
    expect(f.minutes).toBeLessThanOrEqual(50);
  });
  it("too little time for a key session: an easy ride, or rest", () => {
    const f = fitDay({ ...base, minutes: 35 });
    expect(f.libraryId === null || !LIBRARY_BY_ID[f.libraryId]!.isKey).toBe(true);
    expect(fitDay({ ...base, minutes: 15 }).libraryId).toBeNull();
  });
  it("harder and easier move the dose about a level", () => {
    const lv = (e: -1 | 0 | 1) => { const f = fitDay({ ...base, minutes: 120, effort: e }); return sessionLevel(f.libraryId!, f.params)!.level; };
    expect(lv(1)).toBeGreaterThan(lv(0));
    expect(lv(-1)).toBeLessThan(lv(0));
  });
  it("an easy day fills the time; a long window becomes a long ride", () => {
    const easy: PlannedSessionInput = { date: addDays(TODAY, 5), slot: "morning", libraryId: "z2-endurance", params: { minutes: 150 } };
    const o = others.filter((x) => x.date !== easy.date);
    const f = fitDay({ ...base, date: easy.date, current: easy, others: o, minutes: 105 });
    expect(f).toMatchObject({ libraryId: "z2-endurance", params: { minutes: 105 } });
    const long = fitDay({ ...base, date: easy.date, current: easy, others: o, minutes: 240 });
    expect(long.libraryId).toBe("long-ride");
    expect(summarise(buildSession(long.libraryId!, long.params)).minutes).toBe(240);
  });
});
