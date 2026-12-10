import { describe, expect, it } from "vitest";
import { addDays, range } from "../src/dates";
import { buildSession, LIBRARY_BY_ID } from "../src/library";
import { summarise } from "../src/metrics";
import { planHorizon, planWeek } from "../src/planner";
import { buildSkeleton, type GoalType } from "../src/skeleton";
import type { ValidationContext } from "../src/validator";

const START = "2026-11-30"; // Monday
const TEMPLATE = [75, 90, 90, 90, 60, 240, 180]; // Mon..Sun minutes available

function availability(start: string, days: number) {
  return Object.fromEntries(range(start, days).map((d, i) => [d, TEMPLATE[i % 7]!]));
}

function ctx(today: string, skeleton: ReturnType<typeof buildSkeleton>, over: Partial<ValidationContext> = {}): ValidationContext {
  return {
    today,
    skeleton,
    availability: availability(skeleton[0]!.start, skeleton.length * 7),
    gymDays: [],
    events: [],
    healthFlags: [],
    history: [],
    ctl: 60,
    atl: 60,
    ...over,
  };
}

const GOALS: GoalType[] = ["ftp", "tt10", "tt25", "tt50", "short_climb", "long_climb", "sprint_crit_road"];

describe("default planner", () => {
  for (const goal of GOALS) {
    it(`${goal}: every week of a 12-week block passes the validator`, () => {
      const eventDate = goal === "ftp" ? undefined : addDays(START, 7 * 11 + 5);
      const skeleton = buildSkeleton({ goal, start: START, hours: 11, ...(eventDate ? { eventDate } : {}) });
      const events = eventDate ? [{ date: eventDate, kind: "race" as const, name: "A race", priority: "A" as const, expectedMinutes: 60, expectedTss: 90 }] : [];
      for (const w of skeleton) {
        const c = ctx(w.start, skeleton, { events });
        const { result, days } = planHorizon({ today: w.start, days: 7, goal, skeleton, ctx: c });
        const fails = result.findings.filter((f) => f.severity === "fail");
        expect(fails, `${goal} week ${w.weekNo} (${w.type}): ${JSON.stringify(fails)}`).toEqual([]);
        expect(days.flatMap((d) => d.sessions).length).toBeGreaterThan(0);
      }
    });
  }

  it("places two key sessions in a build week, apart, with a long ride", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const build = sk.find((w) => w.type === "build")!;
    const s = planWeek({ week: build, goal: "ftp", availability: availability(build.start, 7), gymDays: [], events: [] });
    const keys = s.filter((x) => LIBRARY_BY_ID[x.libraryId]!.isKey);
    expect(keys).toHaveLength(2);
    expect(Math.abs(new Date(keys[0]!.date).getTime() - new Date(keys[1]!.date).getTime())).toBeGreaterThan(86_400_000);
    expect(s.some((x) => x.libraryId === "long-ride")).toBe(true);
  });

  it("keeps the day after heavy legs free of key sessions", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const build = sk.find((w) => w.type === "build")!;
    const gym = [{ date: addDays(build.start, 0), type: "heavy_legs" as const, time: "evening" as const }];
    const s = planWeek({ week: build, goal: "ftp", availability: availability(build.start, 7), gymDays: gym, events: [] });
    const tue = s.find((x) => x.date === addDays(build.start, 1));
    expect(tue?.libraryId ?? "rest").not.toMatch(/threshold|vo2/);
  });

  it("works around a key group ride", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const w = sk[0]!;
    const sat = addDays(w.start, 5);
    const events = [{ date: sat, kind: "group_ride" as const, name: "Chaingang", priority: "key" as const, expectedMinutes: 150, expectedTss: 150 }];
    const c = ctx(w.start, sk, { events });
    const { result, days } = planHorizon({ today: w.start, days: 7, goal: "ftp", skeleton: sk, ctx: c });
    expect(result.findings.filter((f) => f.severity === "fail")).toEqual([]);
    expect(days.find((d) => d.date === sat)!.sessions).toEqual([]);
    const fri = days.find((d) => d.date === addDays(sat, -1))!.sessions[0];
    expect(fri?.libraryId ?? "rest").not.toMatch(/threshold|vo2|sprint/);
  });

  it("builds a 14-day horizon with 7 committed and 7 draft days", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const today = addDays(START, 2);
    const { days, result } = planHorizon({ today, goal: "ftp", skeleton: sk, ctx: ctx(today, sk) });
    expect(days).toHaveLength(14);
    expect(days.filter((d) => d.state === "committed")).toHaveLength(7);
    expect(result.findings.filter((f) => f.severity === "fail")).toEqual([]);
  });
});

describe("variety", () => {
  it("rotates key sessions between consecutive weeks of the same phase, keeping the energy systems", () => {
    for (const goal of GOALS) {
      const sk = buildSkeleton({ goal, start: START, hours: 11 });
      const builds = sk.filter((w) => w.type === "build");
      const plans = builds.map((w) => planWeek({ week: w, goal, availability: availability(w.start, 7), gymDays: [], events: [] }).filter((x) => LIBRARY_BY_ID[x.libraryId]!.isKey));
      for (let i = 1; i < plans.length; i++) {
        const ids = (j: number) => plans[j]!.map((x) => x.libraryId).sort().join(",");
        expect(ids(i), `${goal} build weeks ${i} and ${i + 1}`).not.toBe(ids(i - 1));
        const systems = (j: number) => plans[j]!.map((x) => LIBRARY_BY_ID[x.libraryId]!.energySystem).sort().join(",");
        expect(systems(i), `${goal} build weeks keep energy systems`).toBe(systems(i - 1));
      }
    }
  });

  it("a 12-week block uses at least 8 different sessions", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const used = new Set(sk.flatMap((w) => planWeek({ week: w, goal: "ftp", availability: availability(w.start, 7), gymDays: [], events: [] }).map((x) => x.libraryId)));
    expect(used.size).toBeGreaterThanOrEqual(8);
  });
});

describe("health flag", () => {
  it("plans rest while ill, and the empty plan is valid", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const c = ctx(START, sk, { healthFlags: [{ kind: "ill", startedAt: START }] });
    const { days, result } = planHorizon({ today: START, goal: "ftp", skeleton: sk, ctx: c });
    expect(days.flatMap((d) => d.sessions)).toEqual([]);
    expect(result.ok).toBe(true);
  });
});

describe("regression: horizon starting mid-week", () => {
  it("a Saturday start doesn't squeeze the next week to rest days", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const sat = addDays(START, 5);
    const { days, result } = planHorizon({ today: sat, goal: "ftp", skeleton: sk, ctx: ctx(sat, sk) });
    const nextWeek = days.filter((d) => d.date >= addDays(START, 7) && d.date < addDays(START, 14));
    expect(nextWeek.filter((d) => d.sessions.length > 0).length).toBeGreaterThanOrEqual(5);
    expect(result.findings.filter((f) => f.severity === "fail")).toEqual([]);
  });
});

describe("regression: high levels never drop key sessions", () => {
  it("at level 8 every loading week still gets its key sessions, each within its day's time", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const levels = { endurance: 8, tempo: 8, threshold: 8, vo2: 8, anaerobic: 8, sprint: 8 };
    for (const w of sk.filter((x) => ["base", "build", "specialty"].includes(x.type))) {
      const av = availability(w.start, 7);
      const s = planWeek({ week: w, goal: "ftp", availability: av, gymDays: [], events: [], levels });
      const keys = s.filter((x) => LIBRARY_BY_ID[x.libraryId]!.isKey);
      // planWeek places the goal's two interval sessions; a build week's third quality session
      // (often the long ride with efforts) is added by strengthenWeeks in planHorizon.
      expect(keys.length, `week ${w.weekNo}`).toBe(Math.min(w.keyDefault, 2));
      for (const k of keys) expect(summarise(buildSession(k.libraryId, k.params)).minutes).toBeLessThanOrEqual(av[k.date]!);
    }
  });
});

describe("evidence-led quality sessions", () => {
  it("two key sessions a week by default; three only in build overload weeks", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    let run = 0;
    for (const w of sk) {
      run = ["base", "build", "specialty"].includes(w.type) ? run + 1 : 0;
      if (w.type === "build") expect(w.keyDefault, `week ${w.weekNo}`).toBe(run === 2 || run === 3 ? 3 : 2);
      else if (["base", "specialty", "taper"].includes(w.type)) expect(w.keyDefault, `week ${w.weekNo}`).toBe(2);
    }
  });

  it("weak-evidence key sessions are swapped for evidenced ones of the same energy system", async () => {
    const { strengthenWeeks } = await import("../src/planner");
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const w = sk.find((x) => x.type === "build")!;
    const c = ctx(w.start, sk);
    const s = (d: number, libraryId: string, params: Record<string, number> = {}) => ({ date: addDays(w.start, d), slot: "morning" as const, libraryId, params });
    const plan = [s(1, "threshold-cruise"), s(2, "z2-endurance", { minutes: 60 }), s(3, "vo2-pyramid"), s(5, "long-ride", { minutes: 180 }), s(6, "z2-endurance", { minutes: 120 })];
    const out = strengthenWeeks(plan, c, { goal: "ftp" });
    const tue = out.find((x) => x.date === addDays(w.start, 1))!;
    const thu = out.find((x) => x.date === addDays(w.start, 3))!;
    expect(LIBRARY_BY_ID[tue.libraryId]!.energySystem).toBe("threshold");
    expect(LIBRARY_BY_ID[tue.libraryId]!.evidenceGrade).not.toBe("weak");
    expect(LIBRARY_BY_ID[thu.libraryId]!.energySystem).toBe("vo2");
    expect(LIBRARY_BY_ID[thu.libraryId]!.evidenceGrade).not.toBe("weak");
    expect((tue as { reason?: string }).reason).toMatch(/Evidence:/);
  });

  it("every key session a 12-week horizon plans has moderate or strong evidence (ftp goal)", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const { days } = planHorizon({ today: START, goal: "ftp", skeleton: sk, ctx: ctx(START, sk) });
    const keys = days.flatMap((d) => d.sessions).filter((x) => LIBRARY_BY_ID[x.libraryId]!.isKey);
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(LIBRARY_BY_ID[k.libraryId]!.evidenceGrade, k.libraryId).not.toBe("weak");
  });
});

describe("plan-wide volume (Plan Builder style)", () => {
  it("the long ride grows 15 min a loading week, within 3-5 h and a third of the week", () => {
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 14 });
    const loading = sk.filter((w) => ["base", "build", "specialty"].includes(w.type));
    for (let i = 1; i < loading.length; i++) expect(loading[i]!.longRideMin!).toBeGreaterThanOrEqual(loading[i - 1]!.longRideMin!);
    for (const w of loading) {
      expect(w.longRideMin!).toBeGreaterThanOrEqual(150);
      expect(w.longRideMin!).toBeLessThanOrEqual(Math.max(150, 14 * 60 * 0.32));
    }
    for (const w of sk.filter((x) => x.type === "recovery")) expect(w.longRideMin!).toBeLessThanOrEqual(150);
  });

  it("a short week is filled towards its target hours with longer endurance rides", async () => {
    const { strengthenWeeks } = await import("../src/planner");
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const w = sk[0]!;
    const c = ctx(w.start, sk, { availability: Object.fromEntries(range(w.start, 7).map((d, i) => [d, i >= 5 ? 240 : 120])) });
    const s = (d: number, libraryId: string, params: Record<string, number> = {}) => ({ date: addDays(w.start, d), slot: "morning" as const, libraryId, params });
    const plan = [s(0, "recovery-spin", { minutes: 30 }), s(1, "threshold-3x12", { reps: 2 }), s(2, "z2-endurance", { minutes: 60 }), s(3, "z2-endurance", { minutes: 60 }), s(4, "vo2-30-15"), s(5, "z2-endurance", { minutes: 60 }), s(6, "long-ride", { minutes: 150 })];
    const mins = (p: typeof plan) => p.reduce((t, x) => t + summarise(buildSession(x.libraryId, x.params)).minutes, 0);
    const out = strengthenWeeks(plan, c, { goal: "ftp" }) as typeof plan;
    expect(mins(out)).toBeGreaterThan(mins(plan) + 60);
    expect(mins(out)).toBeLessThanOrEqual(w.targetHours * 60 + 15);
    const long = out.find((x) => x.date === addDays(w.start, 6))!;
    expect(long.params.minutes).toBeLessThanOrEqual(w.longRideMin!);
    expect(long.params.minutes).toBeGreaterThan(150);
  });
});

describe("planned to the rider's time (JOIN / TrainerRoad style)", () => {
  const AV = [75, 90, 75, 90, 90, 180, 180]; // 13 h
  const av = (start: string, n: number) => Object.fromEntries(range(start, n).map((d, i) => [d, AV[i % 7]!]));

  it("fits loading and recovery weeks to the time available, keeping the recommendation", async () => {
    const { fitToAvailability } = await import("../src/skeleton");
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const fit = fitToAvailability(sk, av(START, sk.length * 7));
    const base = fit.find((w) => w.type === "base")!;
    expect(base.targetHours).toBe(13); // every day as the rider set it
    expect(base.recommendedHours).toBe(sk.find((w) => w.type === "base")!.targetHours);
    const rec = fit.find((w) => w.type === "recovery")!;
    expect(rec.easyVolume).toBe(true);
    expect(rec.targetHours).toBe(13);
  });

  it("a key session uses the day's spare time with easy riding, and empty days get a ride", async () => {
    const { fitToAvailability } = await import("../src/skeleton");
    const { strengthenWeeks } = await import("../src/planner");
    const sk = fitToAvailability(buildSkeleton({ goal: "ftp", start: START, hours: 11 }), av(START, 84));
    const w = sk[0]!;
    const c = ctx(w.start, sk, { availability: av(START, 84), history: [] });
    const s = (d: number, libraryId: string, params: Record<string, number> = {}) => ({ date: addDays(w.start, d), slot: "morning" as const, libraryId, params });
    const plan = [s(0, "recovery-spin", { minutes: 45 }), s(1, "vo2-30-15", { reps: 13, sets: 2 }), s(3, "threshold-3x12", { reps: 2 }), s(5, "long-ride", { minutes: 150 }), s(6, "z2-endurance", { minutes: 120 })];
    const out = strengthenWeeks(plan, c, { goal: "ftp" }) as typeof plan;
    const mins = (x: (typeof plan)[number]) => summarise(buildSession(x.libraryId, x.params)).minutes;
    const tue = out.find((x) => x.date === addDays(w.start, 1))!;
    expect(mins(tue)).toBeGreaterThan(80);
    expect(mins(tue)).toBeLessThanOrEqual(90);
    expect(out.some((x) => x.date === addDays(w.start, 2))).toBe(true); // Wednesday had time and no ride
    const total = out.reduce((t, x) => t + mins(x), 0);
    expect(total).toBeGreaterThan(11.5 * 60);
    expect(out.find((x) => x.date === w.start)!.params.minutes).toBe(75); // the easy day fills its slot, all recovery riding
  });

  it("trims a week's middle zone back to its phase share", async () => {
    const { strengthenWeeks } = await import("../src/planner");
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const w = sk[0]!;
    const c = ctx(w.start, sk);
    const s = (d: number, libraryId: string, params: Record<string, number> = {}) => ({ date: addDays(w.start, d), slot: "morning" as const, libraryId, params });
    const plan = [s(1, "threshold-3x12", { reps: 2 }), s(2, "z2-endurance", { minutes: 90 }), s(3, "vo2-30-15"), s(4, "recovery-spin", { minutes: 30 }), s(5, "long-ride-tempo-finish", { minutes: 240, finish_min: 30 }), s(6, "tempo-long", { reps: 2, rep_min: 40 })];
    const out = strengthenWeeks(plan, c, { goal: "ftp" });
    const z = out.reduce((t, x) => { const q = summarise(buildSession(x.libraryId, x.params)).zones; return { all: t.all + q.low + q.mid + q.high, mid: t.mid + q.mid }; }, { all: 0, mid: 0 });
    expect((100 * z.mid) / z.all).toBeLessThanOrEqual(12.5);
  });
});

describe("fitToAvailability: the short day", () => {
  it("a week with a day off already keeps all its other time", async () => {
    const { fitToAvailability } = await import("../src/skeleton");
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 11 });
    const av = Object.fromEntries(range(START, 7).map((d, i) => [d, [0, 90, 75, 90, 90, 180, 180][i]!]));
    expect(fitToAvailability(sk, av)[0]!.targetHours).toBe(11.75);
  });
});

describe("goal profiles and placement (report P1)", () => {
  const RIDER = [75, 90, 75, 90, 90, 180, 180];
  const av = (start: string, days: number) => Object.fromEntries(range(start, days).map((d, i) => [d, RIDER[i % 7]!]));

  it("with heavy legs on Monday, Key A goes on Wednesday and Key B in the long weekend slot, never Tuesday", async () => {
    const { planWeek } = await import("../src/planner");
    for (const goal of GOALS) {
      const sk = buildSkeleton({ goal, start: START, hours: 13 });
      const w = sk.find((x) => x.type === "build" && x.keyDefault === 2)!;
      const gym = [{ date: w.start, type: "heavy_legs" as const, time: "evening" as const }];
      const keys = planWeek({ week: w, goal, availability: av(w.start, 7), gymDays: gym, events: [] }).filter((x) => LIBRARY_BY_ID[x.libraryId]!.isKey);
      const dows = keys.map((k) => range(w.start, 7).indexOf(k.date));
      expect(dows, goal).toContain(2); // Wednesday
      expect(dows.some((d) => d >= 5), goal).toBe(true); // Saturday or Sunday
      expect(dows, goal).not.toContain(1);
      expect(dows, goal).not.toContain(0);
    }
  });

  it("each goal's build keys differ: TT goals ride race pace, the sprint goal sprints", async () => {
    const { planWeek } = await import("../src/planner");
    const ids = (goal: GoalType) => {
      const sk = buildSkeleton({ goal, start: START, hours: 13 });
      const w = sk.find((x) => x.type === "build")!;
      return planWeek({ week: w, goal, availability: av(w.start, 7), gymDays: [], events: [] }).map((x) => LIBRARY_BY_ID[x.libraryId]!.energySystem);
    };
    expect(ids("tt10")).toContain("race_pace");
    expect(ids("tt50")).toContain("race_pace");
    expect(ids("sprint_crit_road")).toContain("sprint");
  });

  it("a goal's race pace stays at the goal's intensity whatever the rider's level", async () => {
    const { planWeek } = await import("../src/planner");
    const { DEFAULT_LEVELS } = await import("../src/progression");
    const sk = buildSkeleton({ goal: "tt50", start: START, hours: 13 });
    const w = sk.find((x) => x.type === "build")!;
    const rp = planWeek({ week: w, goal: "tt50", availability: av(w.start, 7), gymDays: [], events: [], levels: { ...DEFAULT_LEVELS, threshold: 8 } }).find((x) => x.libraryId === "race-pace-long")!;
    expect(rp.params.work_pct).toBe(90);
  });

  it("readiness amber turns a key session today into steady riding of the same length", async () => {
    const { softenForReadiness } = await import("../src/planner");
    const sk = buildSkeleton({ goal: "ftp", start: START, hours: 13 });
    const c = ctx(START, sk, { readiness: { state: "amber", reasons: ["Legs sore"], hrvBaseline: false, hrvDays: 0, lastHrv: null, wellnessDays: 1, signals: ["wellness"] } });
    const out = softenForReadiness([{ date: START, slot: "morning", libraryId: "vo2-30-15", params: {} }, { date: addDays(START, 3), slot: "morning", libraryId: "threshold-4x8", params: {} }], c);
    expect(out[0]!.libraryId).toBe("z2-endurance");
    expect(out[1]!.libraryId).toBe("threshold-4x8");
  });
});

describe("long-ride variety", () => {
  it("weekend long rides change format week to week and differ within the weekend", async () => {
    const { fitToAvailability } = await import("../src/skeleton");
    const RIDER = [75, 90, 75, 90, 90, 180, 180];
    const sk0 = buildSkeleton({ goal: "ftp", start: START, hours: 13 });
    const av = Object.fromEntries(range(START, sk0.length * 7 + 14).map((d, i) => [d, RIDER[i % 7]!]));
    const sk = fitToAvailability(sk0, av);
    const gym = range(START, sk.length * 7).filter((_, i) => i % 7 === 0).map((date) => ({ date, type: "heavy_legs" as const, time: "evening" as const }));
    const weekends: string[][] = [];
    for (const w of sk.slice(0, 4)) {
      const c = ctx(w.start, sk, { availability: av, gymDays: gym });
      const { days, result } = planHorizon({ today: w.start, days: 7, goal: "ftp", skeleton: sk, ctx: c });
      expect(result.findings.filter((f) => f.severity === "fail")).toEqual([]);
      const we = days.slice(5).flatMap((d) => d.sessions).filter((s) => !LIBRARY_BY_ID[s.libraryId]!.isKey && summarise(buildSession(s.libraryId, s.params)).minutes >= 120).map((s) => s.libraryId);
      weekends.push(we);
    }
    const all = weekends.flat();
    expect(new Set(all).size).toBeGreaterThanOrEqual(3);
    for (const we of weekends) if (we.length === 2) expect(we[0]).not.toBe(we[1]);
  });
});
