import { describe, expect, it } from "vitest";
import { addDays, APPROACHES, type Approach, buildHours, buildSession, buildSkeleton, estimateTss, fitToAvailability, LIBRARY_BY_ID, maxRise, planHorizon, range, recentHours, returnAfter, returnCheckDue, RIDER_TYPES, type RiderStyle, shapeWeeks, type SkeletonWeek, startLevels, stepFitness, suggestRiderType, summarise, typicalHours, type ValidationContext } from "../src/index";

const MON = "2026-08-31";
const WEEK = [60, 75, 75, 75, 0, 210, 150];
const mins = (s: { libraryId: string; params: Record<string, number> }) => summarise(buildSession(s.libraryId, s.params)).minutes;
const hard = (s: { libraryId: string; params: Record<string, number> }) => { const z = summarise(buildSession(s.libraryId, s.params)).zones; return LIBRARY_BY_ID[s.libraryId]!.isKey || z.mid + z.high >= 20; };
const avail = (week: number[]) => Object.fromEntries(range(addDays(MON, -7), 200).map((d, i) => [d, week[i % 7]!]));

/** Ride the plan week after week, exactly as planned. */
function season(style: RiderStyle | null, ridesH: number, ctl0: number, opts: { week?: number[]; weeks?: number; goal?: "ftp" | "climbing" | "sportive" } = {}) {
  const goal = opts.goal ?? "ftp";
  const av = avail(opts.week ?? WEEK);
  const sk0 = fitToAvailability(buildSkeleton({ goal: goal as never, start: MON, hours: 11 }), av);
  let history = range(addDays(MON, -42), 42).map((d, i) => ({ date: d, minutes: ([0, 1, 1, 0, 1, 2, 2][i % 7]! * ridesH * 60) / 7, tss: ([0, 1, 1, 0, 1, 2, 2][i % 7]! * ridesH * 45) / 7, hadKey: false }));
  let f = { ctl: ctl0, atl: ctl0 };
  const out: { week: SkeletonWeek; hours: number; keys: number; rise: number; fails: string[]; sessions: { date: string; libraryId: string; params: Record<string, number> }[] }[] = [];
  for (let w = 0; w < (opts.weeks ?? 9); w++) {
    const today = addDays(MON, 7 * w);
    const sk = shapeWeeks(sk0, style, style ? buildHours(sk0, { style, today, history, ctl: f.ctl, ramp: null }) : null);
    const ctx: ValidationContext = { today, skeleton: sk, availability: av, gymDays: [], events: [], healthFlags: [], history, ...f, ...(style ? { maxRise: maxRise(style) } : {}) };
    const r = planHorizon({ today, goal: goal as never, skeleton: sk, levels: startLevels(style?.type), ctx });
    const sessions = r.days.slice(0, 7).flatMap((d) => d.sessions);
    const before = f.ctl;
    for (const d of range(today, 7)) {
      const day = sessions.filter((s) => s.date === d);
      const tss = day.reduce((t, s) => t + estimateTss(buildSession(s.libraryId, s.params)), 0);
      f = stepFitness(f.ctl, f.atl, tss);
      history.push({ date: d, minutes: day.reduce((t, s) => t + mins(s), 0), tss, hadKey: day.some((s) => LIBRARY_BY_ID[s.libraryId]!.isKey) });
    }
    history = history.slice(-42);
    out.push({ week: sk[w]!, hours: sessions.reduce((t, s) => t + mins(s), 0) / 60, keys: sessions.filter((s) => LIBRARY_BY_ID[s.libraryId]!.isKey).length, rise: f.ctl - before, fails: r.result.findings.filter((x) => x.severity === "fail").map((x) => `${x.rule}: ${x.message}`), sessions });
  }
  return out;
}

describe("rider types", () => {
  it("suggests the type from a typical good week, so time off doesn't make a trained rider a beginner", () => {
    expect([1, 3, 5.9, 6, 9, 12].map((h) => suggestRiderType(h))).toEqual(["new", "regular", "regular", "committed", "committed", "racer"]);
    expect(suggestRiderType(9, 4.3)).toBe("racer");
    expect(typicalHours([8, 9, 7, 8, 0, 0, 0, 0])).toBe(8);
    expect(typicalHours([0, 0, 0])).toBe(0);
  });

  it("asks a beginner for little and a racer for a lot, in the same free time", () => {
    const beginner = season({ type: "new", approach: "balanced" }, 2, 10);
    const racer = season({ type: "racer", approach: "balanced" }, 10, 80);
    expect(Math.max(...beginner.map((w) => w.keys))).toBe(1);
    expect(beginner.slice(0, 2).every((w) => w.keys === 0)).toBe(true);
    expect(beginner.flatMap((w) => w.sessions).filter((s) => LIBRARY_BY_ID[s.libraryId]!.isKey).every((s) => LIBRARY_BY_ID[s.libraryId]!.energySystem === "threshold")).toBe(true);
    expect(beginner[0]!.hours).toBeLessThan(3);
    expect(racer[0]!.hours).toBeGreaterThan(9);
    expect(Math.min(...racer.filter((w) => w.week.type !== "recovery").map((w) => w.keys))).toBeGreaterThanOrEqual(2);
  });

  it("every type and approach gets valid weeks that build, easier weeks that are shorter, and hard days apart", () => {
    for (const type of RIDER_TYPES) for (const approach of APPROACHES) {
      const [h, ctl] = { new: [1.5, 8], regular: [4, 25], committed: [7, 45], racer: [10, 75] }[type] as [number, number];
      const s = season({ type, approach }, h, ctl, { weeks: 7, week: type === "racer" ? [90, 120, 120, 120, 60, 270, 210] : WEEK });
      for (const w of s) {
        const at = `${type}/${approach} ${w.week.start}`;
        expect(w.fails, at).toEqual([]);
        expect(w.hours, at).toBeLessThanOrEqual(w.week.targetHours * 1.1 + 0.25);
        expect(w.rise, at).toBeLessThanOrEqual(maxRise({ type, approach }) + 0.01);
        expect(w.keys, at).toBeLessThanOrEqual(w.week.keyMax!);
        const days = w.sessions.filter(hard).map((x) => x.date).sort();
        for (let i = 1; i < days.length; i++) expect(days[i], at).not.toBe(addDays(days[i - 1]!, 1));
      }
      const easy = s.findIndex((w) => w.week.type === "recovery");
      expect(s[easy - 1]!.hours, `${type}/${approach} builds`).toBeGreaterThan(s[0]!.hours);
      expect(s[easy]!.hours, `${type}/${approach} recovers`).toBeLessThan(s[easy - 1]!.hours * 0.8);
    }
  }, 30_000);

  it("pushes faster than gentle, and never past the time the rider has", () => {
    const at = (approach: Approach) => season({ type: "committed", approach }, 6, 40, { weeks: 4 }).at(-1)!.hours;
    expect(at("push")).toBeGreaterThan(at("gentle"));
    const tight = season({ type: "racer", approach: "push" }, 9, 60, { week: [0, 60, 60, 60, 0, 120, 90], weeks: 4 });
    for (const w of tight) expect(w.hours).toBeLessThanOrEqual(6.5);
  });

  it("changes nothing until a type is chosen", () => {
    const sk = fitToAvailability(buildSkeleton({ goal: "ftp", start: MON, hours: 11 }), avail(WEEK));
    expect(shapeWeeks(sk, null, null)).toBe(sk);
    expect(startLevels(null)).toEqual(startLevels("committed"));
  });

  it("keeps this week's hours steady as it's ridden, and one big or easy week doesn't swing them", () => {
    const h = (weeks: number[]) => weeks.flatMap((x, k) => range(addDays(MON, -7 * (k + 1)), 7).map((date) => ({ date, minutes: (x * 60) / 7 })));
    expect(recentHours(h([4, 8, 8, 7, 7, 7]), MON)).toBeCloseTo(8);
    expect(recentHours(h([15, 5, 5, 5, 5, 5]), MON)).toBeLessThanOrEqual(13);
    expect(recentHours(h([0, 0, 0, 0, 0, 0]), MON)).toBe(0);
    const sk = fitToAvailability(buildSkeleton({ goal: "ftp", start: MON, hours: 11 }), avail(WEEK));
    const history = h([7, 7, 7, 7, 7, 7]).map((x) => ({ ...x, tss: x.minutes * 0.75 }));
    const on = (today: string, prior?: number) => buildHours(sk, { style: { type: "committed", approach: "balanced" }, today, history, ctl: 45, ramp: null, prior })[MON]!;
    const first = on(MON);
    expect(on(addDays(MON, 4), first)).toBe(first);
  });
});

describe("how did that week back go?", () => {
  const flags = [{ kind: "injured" as const, startedAt: "2026-08-01", clearedAt: "2026-09-01" }]; // 31 days off
  it("asks for three days after each week ends, once", () => {
    expect(returnCheckDue(flags, "2026-09-07", [])).toBeNull();
    const due = returnCheckDue(flags, "2026-09-08", []);
    expect(due).toMatchObject({ stage: 0, end: "2026-09-07" });
    expect(returnCheckDue(flags, "2026-09-10", [])).not.toBeNull();
    expect(returnCheckDue(flags, "2026-09-11", [])).toBeNull();
    expect(returnCheckDue(flags, "2026-09-09", ["2026-09-07"])).toBeNull();
    expect(returnCheckDue([...flags, { kind: "ill", startedAt: "2026-09-08" }], "2026-09-08", [])).toBeNull();
  });
  it("still asks about the last week once the return is over, and not about weeks that were skipped", () => {
    const end = (() => { let last = ""; for (const d of range("2026-09-02", 60)) { const x = returnCheckDue(flags, d, []); if (x) last = x.end; } return last; })();
    expect(returnCheckDue(flags, addDays(end, 1), [])).toMatchObject({ end });
    expect(returnCheckDue(flags, "2026-09-08", [], "2026-09-06")).toBeNull();
  });
  it("repeats the week when it was tough, eases back one when it hurt, else carries on", () => {
    expect(returnAfter("right", 1, "2026-09-15")).toBeNull();
    expect(returnAfter("easy", 1, "2026-09-15")).toBeNull();
    expect(returnAfter("tough", 1, "2026-09-15")).toBe("2026-09-08"); // week 2 starts again today
    expect(returnAfter("hurt", 1, "2026-09-15")).toBe("2026-09-15"); // back to week 1
    expect(returnAfter("hurt", 0, "2026-09-08")).toBe("2026-09-08");
  });
});

