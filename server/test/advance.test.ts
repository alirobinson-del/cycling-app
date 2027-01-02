import { addDays, buildSkeleton, DEFAULT_LEVELS, type HealthFlag, LIBRARY_BY_ID, range, returnRamp, stageOn, type ValidationContext, weekStart, withRampFrom } from "@coach/core";
import { describe, expect, it } from "vitest";
import { answerReturn, confirmMove, type MoveView, planMove, returnCheck, undoMove } from "../src/advance";
import type { CoachDeps } from "../src/coach";
import { commitPlanChange } from "../src/commit";
import type { IntervalsEvent } from "../src/intervals";
import { RIDER_SWAP_REASON } from "../src/jobs";
import { MemoryStore } from "../src/store";

const MON = "2026-11-30";
const TODAY = addDays(MON, 8); // Tuesday of week 2
const WEEK = [60, 75, 75, 75, 60, 180, 150];

function setUp(opts: { race?: boolean; flags?: HealthFlag[]; today?: string; ridden?: boolean } = {}) {
  const store = new MemoryStore();
  store.levels = async () => DEFAULT_LEVELS;
  let flags: HealthFlag[] = opts.flags ?? [{ kind: "injured", startedAt: addDays(TODAY, -20), clearedAt: TODAY }];
  let start = MON;
  const saved: MoveView[] = [];
  const checks: { end: string; answer: string; view: MoveView | null }[] = [];
  const writes: IntervalsEvent[][] = [];
  const rider = (v?: MoveView) => {
    const skeleton = buildSkeleton({ goal: "ftp", start: addDays(start, -7 * (v?.weeks ?? 0)), hours: 8 });
    const healthFlags = v?.rampFrom || v?.rampBack !== undefined ? withRampFrom(flags, v.rampFrom ?? v.rampBack ?? null) : flags;
    const ctx: ValidationContext = { today: TODAY, skeleton, availability: Object.fromEntries(range(MON, 90).map((d, i) => [d, WEEK[i % 7]!])), gymDays: [], events: [], healthFlags, history: [], ctl: 50, atl: 45 };
    return { ftp: 250, goal: "ftp" as const, skeleton, ctx: () => ctx };
  };
  const d = {
    store,
    writer: { upsertEvents: async (e: IntervalsEvent[]) => { writes.push(e); return e.map((x, i) => ({ ...x, id: i + 1 })); }, deleteEvent: async () => undefined },
    today: () => opts.today ?? TODAY,
    rider: async () => rider(),
    moving: {
      rider: async (v: MoveView) => rider(v),
      hasRace: async () => Boolean(opts.race),
      canDelay: async () => !opts.race && start < weekStart(opts.today ?? TODAY),
      checks: async () => ({ answered: checks.map((c) => c.end), movedOn: null }),
      riddenToday: async () => Boolean(opts.ridden),
      saveCheck: async (view: MoveView | null, end: string, answer: string) => { checks.push({ end, answer, view }); if (view) { flags = withRampFrom(flags, view.rampFrom ?? null); start = addDays(start, -7 * view.weeks); } },
      save: async (v: MoveView) => { saved.push(v); flags = withRampFrom(flags, v.rampFrom ?? null); start = addDays(start, -7 * v.weeks); },
      last: async () => (saved.length ? { view: { weeks: -saved[0]!.weeks, rampBack: null }, undo: async () => { const v = saved.pop()!; flags = withRampFrom(flags, null); start = addDays(start, 7 * v.weeks); } } : null),
    },
  } as unknown as CoachDeps;
  return { d, store, saved, writes, checks, start: () => start, flags: () => flags };
}
const ask = (choice: string, hours = 7, weeks = 3) => ({ choice, hours, weeks });

describe("moving ahead", () => {
  it("previews without saving or writing anything", async () => {
    const t = setUp();
    const p = await planMove(t.d, ask("stage:1"));
    expect(p.ok && p.preview.label).toBe("Week 2 of your return");
    expect(p.ok && p.preview.then[0].hours).toBeGreaterThan(0);
    expect(p.ok && p.preview.cautions.some((c) => c.includes("20 days"))).toBe(true);
    expect([t.saved.length, t.writes.length, (await t.store.changes()).length]).toEqual([0, 0, 0]);
  });

  it("moves only with the tick and the stamp of what was shown, and can be undone", async () => {
    const t = setUp();
    const p = await planMove(t.d, ask("week:2"));
    if (!p.ok) throw new Error(p.message);
    const { stamp } = p.preview;
    expect(await confirmMove(t.d, { ...ask("week:2"), stamp })).toMatchObject({ ok: false });
    expect(await confirmMove(t.d, { ...ask("week:2"), declared: true })).toMatchObject({ ok: false, changed: true });
    // A stamp for one choice doesn't confirm another.
    expect(await confirmMove(t.d, { ...ask("week:3"), stamp, declared: true })).toMatchObject({ ok: false, changed: true });
    expect(t.writes).toHaveLength(0);
    expect(await confirmMove(t.d, { ...ask("week:2"), stamp, declared: true })).toMatchObject({ ok: true });
    expect(t.start()).toBe(addDays(MON, -14));
    expect(t.saved[0]!.unrecorded).toEqual({ from: addDays(TODAY, -21), to: addDays(TODAY, -1), hoursAWeek: 7 });
    expect((await t.store.changes()).at(-1)!.rule).toBe("moved ahead");
    expect(await undoMove(t.d)).toMatchObject({ ok: true });
    expect(t.start()).toBe(MON);
    const first = (await t.store.sessionsBetween(TODAY, addDays(TODAY, 6))).filter((s) => s.status === "planned");
    expect(first.some((s) => LIBRARY_BY_ID[s.libraryId]!.isKey)).toBe(false);
    expect(await undoMove(t.d)).toMatchObject({ ok: false });
  });

  it("keeps today's ride and the rider's own choices", async () => {
    const t = setUp({ flags: [] });
    const own = [
      { date: TODAY, slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 75 }, reason: "Planned" },
      { date: addDays(TODAY, 2), slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 55 }, reason: RIDER_SWAP_REASON },
    ];
    const r = await commitPlanChange(t.store, t.d.writer, { plan: own, from: TODAY, to: addDays(TODAY, 13), ctx: (await t.d.rider()).ctx(TODAY), reason: "x", approvedBy: "rider" });
    expect(r.ok).toBe(true);
    const p = await planMove(t.d, ask("week:1"));
    expect(p.ok && p.plan.filter((s) => s.date === TODAY || s.date === addDays(TODAY, 2)).map((s) => s.params)).toEqual([{ minutes: 75 }, { minutes: 55 }]);
    // Less time today than the ride already planned: it stays, and doesn't stop the move.
    WEEK[1] = 45;
    const q = await planMove(t.d, ask("week:1"));
    WEEK[1] = 75;
    expect(q.ok && q.plan.find((s) => s.date === TODAY)!.params).toEqual({ minutes: 75 });
  });

  it("refuses while off, and never moves a block that counts back from a race", async () => {
    expect(await planMove(setUp({ flags: [{ kind: "injured", startedAt: MON }] }).d, ask("week:1"))).toMatchObject({ ok: false });
    expect(await planMove(setUp({ race: true }).d, ask("week:1"))).toMatchObject({ ok: false });
    expect(await planMove(setUp({ race: true }).d, ask("week:0"))).toMatchObject({ ok: true });
  });
});

describe("after each week back", () => {
  const back = (today: string, ridden = false) => setUp({ flags: [{ kind: "injured", startedAt: addDays(MON, -12), clearedAt: addDays(MON, 1) }], today, ridden });
  const end = addDays(MON, 7); // week 1 ends on a Monday

  it("asks once, and a good week changes nothing", async () => {
    const t = back(addDays(end, 1));
    expect(await returnCheck(t.d)).toEqual({ week: 1, weeks: 2, end });
    expect(await answerReturn(t.d, "right", end)).toMatchObject({ ok: true, changed: false });
    expect([t.writes.length, t.checks.length]).toEqual([0, 1]);
    expect(await returnCheck(t.d)).toBeNull();
    expect(await answerReturn(t.d, "tough", end)).toMatchObject({ ok: false });
  });

  it("a tough week is repeated from today, and the block waits for it", async () => {
    const today = addDays(end, 1);
    const t = back(today);
    expect(await answerReturn(t.d, "tough", end)).toMatchObject({ ok: true, changed: true });
    expect(stageOn(returnRamp(t.flags(), today), today)).toBe(0);
    expect(t.start()).toBe(addDays(MON, 7));
    expect(t.writes.length).toBeGreaterThan(0);
    expect((await t.store.changes()).at(-1)).toMatchObject({ rule: "return check", approvedBy: "rider" });
    const week = (await t.store.sessionsBetween(today, addDays(today, 6))).filter((s) => s.status !== "swapped");
    expect(week.filter((s) => LIBRARY_BY_ID[s.libraryId]!.isKey)).toHaveLength(0);
  });

  it("leaves today alone once it's been ridden", async () => {
    const today = addDays(end, 1);
    const t = back(today, true);
    expect(await answerReturn(t.d, "hurt", end)).toMatchObject({ ok: true, changed: true });
    expect(returnRamp(t.flags(), today)?.from).toBe(addDays(today, 1));
  });

  it("only takes an answer for the week it asked about", async () => {
    const t = back(addDays(end, 1));
    expect(await answerReturn(t.d, "tough", addDays(end, -7))).toMatchObject({ ok: false });
    expect(t.checks).toHaveLength(0);
  });
});
