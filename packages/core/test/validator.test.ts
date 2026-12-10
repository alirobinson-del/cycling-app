import { describe, expect, it } from "vitest";
import { addDays, range } from "../src/dates";
import type { SkeletonWeek } from "../src/skeleton";
import { type ActualDay, type PlannedSessionInput, validate, type ValidationContext } from "../src/validator";

const W1 = "2026-11-16"; // Monday, completed reference week
const TODAY = "2026-11-23"; // Monday, week being planned

function history(totalMinutes: number, tss = 450): ActualDay[] {
  return range(W1, 7).map((date) => ({ date, minutes: totalMinutes / 7, tss: tss / 7, hadKey: false }));
}

function ctx(over: Partial<ValidationContext> = {}, week2: SkeletonWeek["type"] = "base"): ValidationContext {
  const skeleton: SkeletonWeek[] = [
    { weekNo: 1, start: W1, type: "base", targetHours: 10, keyDefault: 2 },
    { weekNo: 2, start: TODAY, type: week2, targetHours: 10, keyDefault: 2 },
  ];
  return {
    today: TODAY,
    skeleton,
    availability: Object.fromEntries(range(TODAY, 7).map((d, i) => [d, i >= 5 ? 300 : 150])),
    gymDays: [],
    events: [],
    healthFlags: [],
    history: history(600),
    ctl: 80,
    atl: 85,
    ...over,
  };
}

const [MON, TUE, WED, THU, FRI, SAT, SUN] = range(TODAY, 7) as [string, string, string, string, string, string, string];
const s = (date: string, libraryId: string, params: Record<string, number> = {}): PlannedSessionInput => ({ date, slot: "morning", libraryId, params });

// Mon rest, Tue 4×8, Wed Z2 90, Thu Z2 75, Fri spin, Sat long ride, Sun VO2. About 9.5 h.
const baseline = (): PlannedSessionInput[] => [
  s(TUE, "threshold-4x8"),
  s(WED, "z2-endurance", { minutes: 90 }),
  s(THU, "z2-endurance", { minutes: 75 }),
  s(FRI, "recovery-spin"),
  s(SAT, "long-ride", { minutes: 210 }),
  s(SUN, "vo2-5x4"),
];

const rules = (r: ReturnType<typeof validate>, severity = "fail") => r.findings.filter((f) => f.severity === severity).map((f) => f.rule);

describe("validator", () => {
  it("passes a sensible base week", () => {
    const r = validate(baseline(), ctx());
    expect(r.findings.filter((f) => f.severity === "fail")).toEqual([]);
    expect(r.ok).toBe(true);
  });

  it("rule 14: rejects parameters outside the library range and unknown sessions", () => {
    expect(rules(validate([...baseline().slice(1), s(TUE, "threshold-4x8", { reps: 9 })], ctx()))).toContain(14);
    expect(rules(validate([s(TUE, "made-up")], ctx()))).toContain(14);
  });

  it("rule 6: a session must fit the day's available minutes", () => {
    const c = ctx();
    c.availability[TUE] = 60;
    expect(rules(validate(baseline(), c))).toContain(6);
  });

  it("rule 6: weekly hours no more than 10% above the reference week", () => {
    const c = ctx({ history: history(300) });
    c.skeleton = c.skeleton.map((w) => ({ ...w, targetHours: 4 }));
    expect(rules(validate(baseline(), c))).toContain(6);
  });

  it("rule 6: a short reference week doesn't cap the next one below the block's own target", () => {
    // 5 h ridden against a 10 h target (illness, rides never synced): the cap is 11 h, not 5.5.
    expect(rules(validate(baseline(), ctx({ history: history(300) })))).not.toContain(6);
  });

  it("rule 7: no key sessions on consecutive days", () => {
    const p = baseline().map((x) => (x.date === WED ? s(WED, "threshold-3x12") : x));
    expect(rules(validate(p, ctx()))).toContain(7);
  });

  it("rule 7: a key group ride counts as a key session", () => {
    const events = [{ date: MON, kind: "group_ride" as const, name: "Chaingang", priority: "key" as const, expectedMinutes: 120, expectedTss: 120 }];
    const c = ctx({ events });
    c.availability[MON] = 150;
    expect(rules(validate(baseline(), c))).toContain(7);
  });

  it("rule 3: no more than 3 key sessions in a week", () => {
    const p = [s(MON, "threshold-4x8"), s(WED, "threshold-3x12"), s(FRI, "vo2-5x4"), s(SUN, "sprints-short"), s(SAT, "z2-endurance")];
    expect(rules(validate(p, ctx()))).toContain(3);
  });

  it("rule 4: middle zone over 25% fails", () => {
    const p = [s(TUE, "tempo", { reps: 4, rep_min: 20 }), s(THU, "tempo", { reps: 4, rep_min: 20 }), s(SAT, "tempo", { reps: 4, rep_min: 20 })];
    expect(rules(validate(p, ctx()))).toContain(4);
  });

  it("rule 5: a week needs a rest or very easy day", () => {
    const p = range(TODAY, 7).map((d) => s(d, "z2-endurance", { minutes: 60 }));
    expect(rules(validate(p, ctx()))).toContain(5);
  });

  it("rule 5: a ridden day with little load (commuting both ways) is the week's easy day", () => {
    const tue = range(TODAY, 2)[1]!;
    const rest = range(tue, 6).map((d) => s(d, "z2-endurance", { minutes: 60 }));
    const withMonday = (minutes: number, tss: number) => ctx({ today: tue, history: [...history(600), { date: TODAY, minutes, tss, hadKey: false }] });
    expect(rules(validate(rest, withMonday(62, 34)))).not.toContain(5);
    expect(rules(validate(rest, withMonday(62, 90)))).toContain(5);
  });

  it("rule 8: no key session the day after heavy legs, no sprints within 48 h", () => {
    const gym = [{ date: MON, type: "heavy_legs" as const, time: "evening" as const }];
    expect(rules(validate(baseline(), ctx({ gymDays: gym })))).toContain(8);
    const sprints = [s(WED, "sprints-short"), s(SAT, "long-ride", { minutes: 210 })];
    expect(rules(validate(sprints, ctx({ gymDays: gym })))).toContain(8);
  });

  it("rule 8: upper-body days carry no restriction", () => {
    const gym = [{ date: MON, type: "upper_body" as const, time: "evening" as const }];
    expect(rules(validate(baseline(), ctx({ gymDays: gym })))).not.toContain(8);
  });

  it("rule 8: moderate leg load (a run, maintenance strength) only limits a morning session and next-day sprints", () => {
    // baseline has Tue 4×8 and Sun VO2: a moderate Monday evening run changes nothing.
    const run = (time: "morning" | "evening", date = MON) => [{ date, type: "other" as const, kind: "run" as const, legLoad: "moderate" as const, time }];
    expect(rules(validate(baseline(), ctx({ gymDays: run("evening") })))).not.toContain(8);
    // A morning run on the 4×8 day makes the ride easy.
    expect(rules(validate(baseline(), ctx({ gymDays: run("morning", TUE) })))).toContain(8);
    // Sprints the day after a moderate session are out; two days after is fine.
    expect(rules(validate([s(TUE, "sprints-short"), s(SAT, "long-ride", { minutes: 210 })], ctx({ gymDays: run("evening") })))).toContain(8);
    expect(rules(validate([s(WED, "sprints-short"), s(SAT, "long-ride", { minutes: 210 })], ctx({ gymDays: run("evening") })))).not.toContain(8);
  });

  it("rule 8: a heavy run counts like heavy-legs gym, and a light swim like nothing", () => {
    const long = [{ date: MON, type: "other" as const, kind: "run" as const, legLoad: "heavy" as const, time: "evening" as const }];
    expect(rules(validate(baseline(), ctx({ gymDays: long })))).toContain(8);
    const swim = [{ date: MON, type: "other" as const, kind: "swim" as const, legLoad: "light" as const, time: "morning" as const }];
    expect(rules(validate(baseline(), ctx({ gymDays: swim })))).not.toContain(8);
  });

  it("rule 2: no added load when form is below −30", () => {
    expect(rules(validate(baseline(), ctx({ atl: 140 })))).toContain(2);
  });

  it("rule 9: recovery week at most 70% of the reference week", () => {
    expect(rules(validate(baseline(), ctx({}, "recovery")))).toContain(9);
  });

  it("rule 10: taper week at most 60% of the reference week", () => {
    expect(rules(validate(baseline(), ctx({}, "taper")))).toContain(10);
  });

  it("rule 11: a 12 h+ week needs a ride of 3 h or more", () => {
    const p = range(TODAY, 7).map((d) => s(d, "z2-endurance", { minutes: 110 }));
    const c = ctx({ history: history(720) });
    for (const d of range(TODAY, 7)) c.availability[d] = 300;
    expect(rules(validate(p, c))).toContain(11);
  });

  it("rule 11: estimated days (rides never synced) don't count towards the 12 h", () => {
    // Planning from Wednesday: Monday and Tuesday were estimated at 4 h each, the rest is 6 h.
    const wed = addDays(TODAY, 2);
    const p = range(wed, 5).map((d) => s(d, "z2-endurance", { minutes: 72 }));
    const est = range(TODAY, 2).map((date) => ({ date, minutes: 240, tss: 180, hadKey: false, estimated: true }));
    const c = ctx({ today: wed, history: [...history(720), ...est] });
    for (const d of range(TODAY, 7)) c.availability[d] = 300;
    expect(rules(validate(p, c))).not.toContain(11);
  });

  it("rule 12: an active health flag blocks key sessions until cleared", () => {
    const flag = { kind: "ill" as const, startedAt: "2026-11-21" };
    expect(rules(validate(baseline(), ctx({ healthFlags: [flag] })))).toContain(12);
    expect(rules(validate(baseline(), ctx({ healthFlags: [{ ...flag, clearedAt: "2026-11-22" }] })))).not.toContain(12);
  });

  it("refuses to plan in the past", () => {
    expect(validate([s("2026-11-20", "z2-endurance")], ctx()).ok).toBe(false);
  });
});

describe("easy-volume recovery week", () => {
  it("rule 9: full hours are fine when the load comes out; intensity is not", () => {
    const c = ctx({}, "recovery");
    c.skeleton = c.skeleton.map((w) => (w.type === "recovery" ? { ...w, easyVolume: true } : w));
    const easy = [s(TUE, "z2-endurance", { minutes: 90 }), s(WED, "z2-endurance", { minutes: 90 }), s(THU, "threshold-3x12", { reps: 2, rep_min: 10 }), s(FRI, "recovery-spin"), s(SAT, "long-ride", { minutes: 210 }), s(SUN, "z2-endurance", { minutes: 120 })];
    expect(rules(validate(easy, c))).not.toContain(9);
    const hard = easy.map((x) => (x.date === SUN ? s(SUN, "tempo-long", { reps: 2, rep_min: 40 }) : x.date === WED ? s(WED, "tempo-long", { reps: 2, rep_min: 40 }) : x));
    expect(rules(validate(hard, c))).toContain(9);
  });
});
