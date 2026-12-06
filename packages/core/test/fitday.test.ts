import { describe, expect, it } from "vitest";
import { addDays, buildSession, buildSkeleton, DEFAULT_LEVELS, extendKeyDays, fitDay, fitRamp, validate, LIBRARY_BY_ID, type PlannedSessionInput, range, sessionLevel, summarise } from "../src";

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

describe("ride longer: spare time becomes easy endurance", () => {
  it("Edit day with fill adds the spare as extend_min; intervals and level unchanged", () => {
    const plain = fitDay({ ...base, minutes: 180 });
    const full = fitDay({ ...base, minutes: 180, fill: true });
    expect(full.libraryId).toBe(plain.libraryId);
    expect(full.params.extend_min).toBeGreaterThanOrEqual(20);
    expect(full.minutes).toBeLessThanOrEqual(180);
    expect(full.minutes).toBeGreaterThan(plain.minutes);
    expect(sessionLevel(full.libraryId!, full.params)!.level).toBeCloseTo(sessionLevel(plain.libraryId!, plain.params)!.level, 1);
    expect(fitDay({ ...base, minutes: 70, fill: true }).params.extend_min).toBeUndefined();
  });
  it("the extra block sits before the cool-down", () => {
    const w = buildSession("threshold-4x8", { extend_min: 60 });
    const titles = w.blocks.map((b) => b.title ?? "");
    expect(titles.indexOf("Extra endurance")).toBe(titles.length - 2);
    expect(summarise(w).minutes - summarise(buildSession("threshold-4x8", {})).minutes).toBe(60);
  });
  it("extendKeyDays fills toward the weekly target only, on chosen dates", () => {
    const plan = [key, ...others];
    const roomy = { ...ctx, availability: { ...ctx.availability, [tue]: 180 } };
    const out = extendKeyDays(plan, roomy, undefined, addDays(TODAY, 6));
    const wk = sk.find((w) => w.start <= tue && addDays(w.start, 7) > tue)!;
    const total = out.reduce((t, s) => t + summarise(buildSession(s.libraryId, s.params)).minutes, 0);
    expect(total).toBeLessThanOrEqual(wk.targetHours * 60 + 15);
    expect(out.some((s) => (s.params.extend_min ?? 0) >= 20)).toBe(true);
    expect(out.every((s) => !s.params.extend_min || LIBRARY_BY_ID[s.libraryId]!.isKey)).toBe(true);
    const only = extendKeyDays(plan, roomy, [others[0]!.date], addDays(TODAY, 6));
    expect(only.find((s) => s.date === tue)!.params.extend_min).toBeUndefined();
    expect(plan[0]!.params.extend_min).toBeUndefined(); // input not mutated
  });
  it("a week the horizon cuts off isn't extended (its unplanned days aren't spare hours)", () => {
    const plan = [key, ...others];
    const roomy = { ...ctx, availability: { ...ctx.availability, [tue]: 180 } };
    const cut = extendKeyDays(plan, roomy, undefined, addDays(TODAY, 4)); // plan ends Friday
    expect(cut.every((s) => !s.params.extend_min)).toBe(true);
  });
});

describe("fitRamp: a week over the 10% ramp is trimmed locally", () => {
  // Week 1 is a known 5 hours, so week 2 may be at most 5.5 hours; the plan asks for over 9.
  // (Week 1's own target is set under 5 hours, so its real riding sets the cap.)
  const roomy = { ...ctx, skeleton: ctx.skeleton.map((w) => ({ ...w, targetHours: Math.min(w.targetHours, 4) })), availability: Object.fromEntries(Object.keys(ctx.availability).map((d) => [d, 300])) };
  const w2 = (n: number) => addDays(TODAY, 7 + n);
  const plan: PlannedSessionInput[] = [
    { date: addDays(TODAY, 5), slot: "morning", libraryId: "z2-endurance", params: { minutes: 180 } },
    { date: addDays(TODAY, 6), slot: "morning", libraryId: "z2-endurance", params: { minutes: 120 } },
    { date: w2(1), slot: "morning", libraryId: "threshold-4x8", params: { extend_min: 60 } },
    { date: w2(5), slot: "morning", libraryId: "long-ride", params: { minutes: 240 } },
    { date: w2(6), slot: "morning", libraryId: "z2-endurance", params: { minutes: 180 } },
  ];
  const rampFails = (p: PlannedSessionInput[]) => validate(p, roomy).findings.some((f) => f.rule === 6 && f.severity === "fail" && f.message.startsWith("Week is"));
  it("trims extra endurance first, then long easy rides, until rule 6 passes; keys keep their intervals", () => {
    expect(rampFails(plan)).toBe(true);
    const out = fitRamp(plan, roomy);
    expect(rampFails(out)).toBe(false);
    expect(out[2]!.params.extend_min).toBeUndefined();
    expect(out[2]!.libraryId).toBe("threshold-4x8");
    expect(out.slice(0, 2).map((x) => x.params.minutes)).toEqual([180, 120]); // the reference week isn't touched
    expect(plan[2]!.params.extend_min).toBe(60); // input untouched
  });
  it("with extensionsOnly, only extra endurance is trimmed", () => {
    const out = fitRamp(plan, roomy, undefined, true);
    expect(out[2]!.params.extend_min).toBeUndefined();
    expect(out[3]!.params.minutes).toBe(240);
    expect(out[4]!.params.minutes).toBe(180);
  });
});
