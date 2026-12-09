import { addDays, buildSkeleton, LIBRARY_BY_ID, range, type ValidationContext } from "@coach/core";
import { describe, expect, it } from "vitest";
import { fillReason, type LlmReply, type LlmTurn, planWithClaude, type PlannerLlm, type PlanRequest } from "../src/planner-ai";
import { type Deps, RIDER_SWAP_REASON, runOne } from "../src/jobs";
import { commitPlanChange } from "../src/commit";
import { MemoryStore } from "../src/store";
import type { IntervalsClient, IntervalsEvent } from "../src/intervals";

const TODAY = "2026-11-30"; // Monday
const sk = buildSkeleton({ goal: "ftp", start: TODAY, hours: 11 });
const TEMPLATE = [75, 90, 90, 90, 60, 240, 180];
const ctx = (): ValidationContext => ({
  today: TODAY,
  skeleton: sk,
  availability: Object.fromEntries(range(sk[0]!.start, 90).map((d, i) => [d, TEMPLATE[i % 7]!])),
  gymDays: [],
  events: [],
  healthFlags: [],
  history: [],
  ctl: 60,
  atl: 62,
});
const req = (over: Partial<PlanRequest> = {}): PlanRequest => ({ today: TODAY, goal: "ftp", skeleton: sk, ctx: ctx(), ftp: 390, fixed: [], ...over });

/** A sensible fortnight in the model's output format. */
function goodDays(reasonFor: (s: string) => string = () => "Week {week_no} of {weeks_total}; keeps you fresh at form {form}.") {
  const pattern = [
    ["rest", []],
    ["threshold-3x12", [{ name: "reps", value: 2 }]],
    ["z2-endurance", [{ name: "minutes", value: 90 }]],
    ["z2-endurance", [{ name: "minutes", value: 75 }]],
    ["recovery-spin", [{ name: "minutes", value: 45 }]],
    ["long-ride", [{ name: "minutes", value: 210 }]],
    ["sprints-30s", []],
  ] as const;
  return range(TODAY, 14).map((date, i) => {
    const [session, params] = pattern[i % 7]!;
    return { date, slot: "morning", session, params, reason: reasonFor(session) };
  });
}

class FakeLlm implements PlannerLlm {
  calls: LlmTurn[][] = [];
  constructor(private readonly replies: (string | { stop: string })[]) {}
  async send(_system: string, turns: LlmTurn[]): Promise<LlmReply> {
    this.calls.push(turns.map((t) => ({ ...t })));
    const r = this.replies[Math.min(this.calls.length - 1, this.replies.length - 1)]!;
    const text = typeof r === "string" ? r : "";
    return { content: [{ type: "text", text }], text, stopReason: typeof r === "string" ? "end_turn" : r.stop, model: "claude-opus-5-5", usage: { input: 9000, output: 3000, cacheRead: 7000, cacheWrite: 0 } };
  }
}

const json = (days: unknown[]) => JSON.stringify({ days, summary: "Two key sessions a week, long ride on Saturday." });

describe("planWithClaude", () => {
  it("accepts a valid plan and fills placeholders", async () => {
    const llm = new FakeLlm([json(goodDays())]);
    const out = await planWithClaude(llm, req());
    expect(out.source).toBe("claude");
    expect(out.attempts).toBe(1);
    const tue = out.plan.find((p) => p.date === addDays(TODAY, 1))!;
    expect(tue.libraryId).toBe("threshold-3x12");
    expect(tue.reason).toBe("Week 1 of 15; keeps you fresh at form -2.");
  });

  it("sends validator failures back and accepts the corrected plan", async () => {
    const bad = goodDays().map((d, i) => (i === 2 ? { ...d, session: "vo2-5x4", params: [] } : d)); // key on Wed after key on Tue
    const llm = new FakeLlm([json(bad), json(goodDays())]);
    const out = await planWithClaude(llm, req());
    expect(out.source).toBe("claude");
    expect(out.attempts).toBe(2);
    const feedback = llm.calls[1]!.at(-1)!.content as string;
    expect(feedback).toContain("Rule 7");
    expect(llm.calls[1]![1]!.role).toBe("assistant"); // previous answer passed back unchanged
  });

  it("an invented number in a reason is replaced with the session's standard purpose, without a retry", async () => {
    const llm = new FakeLlm([json(goodDays(() => "Your FTP is 412 W so go hard."))]);
    const out = await planWithClaude(llm, req(), { maxRetries: 0 });
    expect(out.source).toBe("claude");
    expect(out.attempts).toBe(1);
    expect(out.plan.every((s) => !s.reason.includes("412"))).toBe(true);
  });

  it("allows numbers from the session name and params", () => {
    const f = { ftp: "390 W", ctl: "60", atl: "62", form: "-2", week_no: "1", weeks_total: "12", target_hours: "10 h", days_to_event: "no race booked" };
    expect(fillReason("4 × 8 at your {ftp} threshold", f, { libraryId: "threshold-4x8", params: { reps: 4 } })).toEqual({ text: "4 × 8 at your 390 W threshold" });
    expect(fillReason("Do 6 reps", f, { libraryId: "threshold-4x8", params: { reps: 4 } })).toHaveProperty("error");
  });

  it("falls back to the default week after repeated failures, refusals or no model", async () => {
    const bad = json(goodDays().map((d) => ({ ...d, session: "vo2-5x4", params: [] })));
    const out = await planWithClaude(new FakeLlm([bad]), req());
    expect(out.source).toBe("default");
    expect(out.attempts).toBe(3);
    expect(out.validation.ok).toBe(true);
    expect((await planWithClaude(new FakeLlm([{ stop: "refusal" }]), req())).source).toBe("default");
    expect((await planWithClaude(null, req())).source).toBe("default");
  });

  it("keeps fixed days and only takes the open ones from the model", async () => {
    const fixed = goodDays().slice(0, 13).filter((d) => d.session !== "rest").map((d) => ({ date: d.date, slot: "morning" as const, libraryId: d.session, params: Object.fromEntries(d.params.map((p) => [p.name, p.value])), reason: "kept" }));
    const answer = goodDays().map((d) => ({ ...d, session: d.session === "rest" ? "rest" : "z2-endurance", params: d.session === "rest" ? [] : [{ name: "minutes", value: 60 }] }));
    const out = await planWithClaude(new FakeLlm([json(answer)]), req({ fixed, open: [addDays(TODAY, 13)] }), { effort: "medium" });
    expect(out.source).toBe("claude");
    expect(out.plan.filter((p) => p.reason === "kept")).toHaveLength(fixed.length);
    expect(out.plan.find((p) => p.date === addDays(TODAY, 13))!.reason).not.toBe("kept");
  });
});

describe("fallback with fixed days", () => {
  it("keeps the days already on the Bolt and fills only the open ones", async () => {
    // Days 1-12 already planned (as the nightly fill finds them), with one day changed by chat.
    const base = (await planWithClaude(null, req())).plan.filter((p) => p.date < addDays(TODAY, 12));
    const fixed = base.map((p) => ({ ...p, reason: "kept" }));
    const out = await planWithClaude(null, req({ fixed, open: [addDays(TODAY, 12), addDays(TODAY, 13)] }));
    expect(out.source).toBe("default");
    expect(out.plan.filter((p) => p.reason === "kept")).toHaveLength(fixed.length);
    expect(out.plan.filter((p) => p.reason !== "kept").every((p) => p.date >= addDays(TODAY, 12))).toBe(true);
    expect(out.validation.ok).toBe(true);
  });
});

describe("plan-horizon job with Claude", () => {
  it("commits Claude's plan, logs usage and cost", async () => {
    const store = new MemoryStore();
    const writes: IntervalsEvent[][] = [];
    const d: Deps = {
      store,
      intervals: {} as IntervalsClient,
      writer: { upsertEvents: async (e: IntervalsEvent[]) => (writes.push(e), e.map((x, i) => ({ ...x, id: i + 1 }))), deleteEvent: async () => undefined } as unknown as Deps["writer"],
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }),
      today: () => TODAY,
      now: () => 0,
      llm: new FakeLlm([json(goodDays())]),
    };
    await store.enqueue("plan-horizon");
    await runOne(d);
    expect((await store.jobs())[0]!.status).toBe("done");
    expect(writes[0]!.length).toBe(6); // days 1-7 minus the rest day
    expect(writes[0]![0]!.description).toContain("Week 1 of 15");
    expect(store.usage).toHaveLength(1);
    expect(store.usage[0]!.costGbp).toBeGreaterThan(0);
    expect((await store.changes())[0]!.reason).toBe("Two key sessions a week, long ride on Saturday.");
  });
});

describe("long-term rules and a steady next two days", () => {
  function deps(store: MemoryStore, llm: FakeLlm): Deps {
    return {
      store,
      intervals: {} as IntervalsClient,
      writer: { upsertEvents: async (e: IntervalsEvent[]) => e.map((x, i) => ({ ...x, id: i + 1 })), deleteEvent: async () => undefined } as unknown as Deps["writer"],
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }),
      today: () => TODAY,
      now: () => 0,
      llm,
    };
  }

  it("a light answer from the planner still gets the week's quality sessions and some tempo", async () => {
    // Only one key session a week and no tempo at all.
    const light = goodDays().map((d) => (d.session === "sprints-30s" ? { ...d, session: "z2-endurance", params: [{ name: "minutes", value: 120 }] } : d));
    const out = await planWithClaude(new FakeLlm([json(light)]), req());
    expect(out.source).toBe("claude");
    expect(out.validation.ok).toBe(true);
    const wk1 = out.plan.filter((p) => p.date <= addDays(TODAY, 6));
    const keys = wk1.filter((p) => LIBRARY_BY_ID[p.libraryId]!.isKey);
    expect(keys.length).toBeGreaterThanOrEqual(sk[0]!.keyDefault);
    expect(wk1.some((p) => ["tempo", "tempo-long", "long-ride-tempo-finish"].includes(p.libraryId) || LIBRARY_BY_ID[p.libraryId]!.energySystem === "tempo")).toBe(true);
  });

  it("the rider's own re-plan keeps tomorrow and the day after as they were, rest days included", async () => {
    const store = new MemoryStore();
    await store.enqueue("plan-horizon");
    await runOne(deps(store, new FakeLlm([json(goodDays())])));
    const before = await store.sessionsBetween(addDays(TODAY, 1), addDays(TODAY, 2));
    // The re-plan's answer would change every day.
    const other = goodDays().map((d) => (d.session === "rest" ? d : { ...d, session: "recovery-spin", params: [{ name: "minutes", value: 45 }] }));
    const llm = new FakeLlm([json(other)]);
    await store.enqueue("plan-horizon", { full: true });
    await runOne(deps(store, llm));
    const sent = JSON.parse(llm.calls[0]![0]!.content as string);
    expect(sent.dates_to_plan).not.toContain(addDays(TODAY, 1));
    expect(sent.dates_to_plan).not.toContain(addDays(TODAY, 2));
    const after = await store.sessionsBetween(addDays(TODAY, 1), addDays(TODAY, 2));
    expect(after.filter((x) => x.status === "planned").map((x) => [x.date, x.libraryId])).toEqual(before.filter((x) => x.status === "planned").map((x) => [x.date, x.libraryId]));
  });
});

describe("adapt triggers in the nightly job", () => {
  it("a missed key session yesterday triggers a full re-plan that asks Claude to repeat it", async () => {
    const store = new MemoryStore();
    const y = addDays(TODAY, -1);
    await store.replaceSessions(y, y, [{ date: y, slot: "morning", libraryId: "threshold-3x12", params: { reps: 2 }, reason: "", externalId: `coach-${y}-morning`, horizonState: "committed", isKey: true, status: "planned" }]);
    const llm = new FakeLlm([json(goodDays())]);
    const d: Deps = {
      store,
      intervals: {} as IntervalsClient,
      writer: { upsertEvents: async (e: IntervalsEvent[]) => e.map((x, i) => ({ ...x, id: i + 1 })), deleteEvent: async () => undefined } as unknown as Deps["writer"],
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }),
      today: () => TODAY,
      now: () => 0,
      llm,
    };
    await store.enqueue("plan-horizon");
    await runOne(d);
    const sent = JSON.parse(llm.calls[0]![0]!.content as string);
    expect(sent.required_sessions).toEqual([expect.objectContaining({ libraryId: "threshold-3x12" })]);
    const change = (await store.changes()).at(-1)!;
    expect(change.approvedBy).toBe("auto_rule");
    expect(change.rule).toBe("missed key session");
  });

  async function evening(seed: (store: MemoryStore) => Promise<void>) {
    const store = new MemoryStore();
    await seed(store);
    const llm = new FakeLlm([json(goodDays())]);
    const d: Deps = {
      store,
      intervals: {} as IntervalsClient,
      writer: { upsertEvents: async (e: IntervalsEvent[]) => e.map((x, i) => ({ ...x, id: i + 1 })), deleteEvent: async () => undefined } as unknown as Deps["writer"],
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }),
      today: () => TODAY,
      now: () => 0,
      llm,
    };
    await store.enqueue("plan-horizon", { review: TODAY });
    await runOne(d);
    return { store, llm };
  }
  const key = (date: string) => ({ date, slot: "morning" as const, libraryId: "threshold-3x12", params: { reps: 2 }, reason: "", externalId: `coach-${date}-morning`, horizonState: "committed" as const, isKey: true, status: "planned" as const });

  it("the 20:00 run reviews today's ride: a failed attempt re-plans tomorrow tonight", async () => {
    const { store, llm } = await evening(async (s) => {
      await s.replaceSessions(TODAY, TODAY, [key(TODAY)]);
      s.ridesOn = async (date) => (date === TODAY ? [{ id: "r1", executionScore: 40 }] : []);
    });
    const sent = JSON.parse(llm.calls[0]![0]!.content as string);
    expect(sent.required_sessions).toEqual([expect.objectContaining({ libraryId: "threshold-3x12", reason: expect.stringContaining("Today's attempt") })]);
    expect((await store.changes()).at(-1)!.rule).toBe("failed key session");
  });

  it("the 20:00 run doesn't call today's key session missed (a late ride may not have synced), but does call yesterday's", async () => {
    const quiet = await evening(async (s) => s.replaceSessions(TODAY, TODAY, [key(TODAY)]));
    expect((await quiet.store.changes()).at(-1)?.rule).not.toBe("missed key session");
    const y = addDays(TODAY, -1);
    const missed = await evening(async (s) => s.replaceSessions(y, y, [key(y)]));
    expect((await missed.store.changes()).at(-1)!.rule).toBe("missed key session");
  });
});

describe("rebalance after a swap", () => {
  async function setup(answer: unknown[] | null) {
    const store = new MemoryStore();
    const sent: { title: string; body: string }[] = [];
    const seed = new FakeLlm([json(goodDays())]);
    const d: Deps = {
      store,
      intervals: {} as IntervalsClient,
      writer: { upsertEvents: async (e: IntervalsEvent[]) => e.map((x, i) => ({ ...x, id: i + 1 })), deleteEvent: async () => undefined } as unknown as Deps["writer"],
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }),
      today: () => TODAY,
      now: () => 0,
      llm: seed,
      notify: { send: async (n) => void sent.push(n) },
    };
    await store.enqueue("plan-horizon");
    await runOne(d);
    // The rider swaps Tuesday's key session for endurance (as the swap action does).
    const tue = addDays(TODAY, 1);
    const plan = (await store.sessionsBetween(TODAY, addDays(TODAY, 13))).filter((s) => s.date !== tue).map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
    plan.push({ date: tue, slot: "morning", libraryId: "z2-endurance", params: { minutes: 75 }, reason: RIDER_SWAP_REASON });
    await commitPlanChange(store, d.writer, { plan, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "swap", approvedBy: "rider" });
    const llm = new FakeLlm(answer ? [json(answer)] : [{ stop: "refusal" }]);
    d.llm = llm;
    await store.enqueue("rebalance", { date: tue, from: { libraryId: "threshold-3x12", params: { reps: 2 } }, to: { libraryId: "z2-endurance", params: { minutes: 75 } } });
    while (await runOne(d));
    return { store, llm, sent, job: (await store.jobs()).filter((j) => j.kind === "rebalance").at(-1)! };
  }

  it("puts a dropped key session back later in the week, commits it automatically and says what moved", async () => {
    const answer = goodDays().map((x) => (x.date === addDays(TODAY, 2) ? { ...x, session: "threshold-3x12", params: [{ name: "reps", value: 2 }] } : x));
    const { store, llm, sent, job } = await setup(answer);
    expect(job.status).toBe("done");
    const msg = JSON.parse(llm.calls[0]![0]!.content as string);
    expect(msg.required_sessions).toEqual([expect.objectContaining({ libraryId: "threshold-3x12" })]);
    expect(msg.situation).toContain("swapped");
    expect(msg.dates_to_plan).toEqual(range(addDays(TODAY, 2), 6)); // the six days after the swap, not the swapped day
    expect((await store.sessionsBetween(addDays(TODAY, 2), addDays(TODAY, 2)))[0]!.libraryId).toBe("threshold-3x12");
    expect((await store.sessionsBetween(addDays(TODAY, 1), addDays(TODAY, 1)))[0]!.libraryId).toBe("z2-endurance"); // the rider's choice stands
    const change = (await store.changes()).at(-1)!;
    expect(change.approvedBy).toBe("auto_rule");
    expect(change.rule).toBe("rebalance after swap");
    expect(sent.at(-1)!.title).toBe("Week rebalanced");
    expect(sent.at(-1)!.body).toMatch(/^Wed: [A-Za-z ]+ to Threshold 3 × 12/);
    expect(sent.at(-1)!.body).not.toMatch(/30-second sprints to 30-second sprints/); // a re-sized dose with the same name isn't a move
  });

  it("changes nothing if Claude is unavailable, rather than undoing the swap with a standard week", async () => {
    const { store, sent } = await setup(null);
    expect((await store.changes()).at(-1)!.reason).toBe("swap");
    expect(sent).toEqual([]);
  });
});

describe("pinned days", () => {
  it("a full re-plan keeps the rider's pinned session and plans the rest around it", async () => {
    const store = new MemoryStore();
    const sat = addDays(TODAY, 5);
    const llm = new FakeLlm([json(goodDays())]);
    const d: Deps = {
      store,
      intervals: {} as IntervalsClient,
      writer: { upsertEvents: async (e: IntervalsEvent[]) => e.map((x, i) => ({ ...x, id: i + 1 })), deleteEvent: async () => undefined } as unknown as Deps["writer"],
      rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }),
      today: () => TODAY,
      now: () => 0,
      llm,
    };
    await store.enqueue("plan-horizon", { full: true, pins: [{ date: sat, libraryId: "z2-endurance", params: { minutes: 150 } }] });
    await runOne(d);
    const msg = JSON.parse(llm.calls[0]![0]!.content as string);
    expect(msg.dates_to_plan).not.toContain(sat);
    expect(msg.fixed_days).toEqual([expect.objectContaining({ date: sat, session: "z2-endurance" })]);
    expect((await store.sessionsBetween(sat, sat))[0]).toMatchObject({ libraryId: "z2-endurance", params: { minutes: 150 } });
  });
});

describe("regression: fallback with days already set", () => {
  it("never swaps set days for a standard week, even when no valid plan exists around them", async () => {
    // Two key sessions back to back on fixed days: nothing around them can make the plan valid.
    const fixed = [
      { date: addDays(TODAY, 1), slot: "morning" as const, libraryId: "threshold-4x8", params: {}, reason: "kept" },
      { date: addDays(TODAY, 2), slot: "morning" as const, libraryId: "vo2-5x4", params: {}, reason: "kept" },
    ];
    const out = await planWithClaude(null, req({ fixed, open: [addDays(TODAY, 13)] }));
    expect(out.source).toBe("default");
    expect(out.plan.filter((p) => p.reason === "kept").map((p) => p.libraryId)).toEqual(["threshold-4x8", "vo2-5x4"]);
  });
});

describe("regression 28 Nov: a full re-plan dropped the rider's Sunday choice", () => {
  it("full re-plans keep days the rider chose; a health flag still clears them", async () => {
    const store = new MemoryStore();
    const sun = addDays(TODAY, 6);
    await store.replaceSessions(TODAY, addDays(TODAY, 13), [{ date: sun, slot: "morning", libraryId: "z2-sprint-touches", params: { minutes: 90 }, reason: RIDER_SWAP_REASON, externalId: `coach-${sun}-morning`, horizonState: "committed", isKey: false, status: "planned" }]);
    const llm = new FakeLlm([json(goodDays())]);
    const d: Deps = { store, intervals: {} as IntervalsClient, writer: { upsertEvents: async (e: IntervalsEvent[]) => e.map((x, i) => ({ ...x, id: i + 1 })), deleteEvent: async () => undefined } as unknown as Deps["writer"], rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: () => ctx() }), today: () => TODAY, now: () => 0, llm };
    await store.enqueue("plan-horizon", { full: true });
    await runOne(d);
    const msg = JSON.parse(llm.calls[0]![0]!.content as string);
    expect(msg.dates_to_plan).not.toContain(sun);
    expect((await store.sessionsBetween(sun, sun)).find((s) => s.status === "planned")).toMatchObject({ libraryId: "z2-sprint-touches" });
  });
});

describe("date-keyed output", () => {
  it("the schema requires every open date, and a date-keyed answer is read like a list", async () => {
    const { schemaFor } = await import("../src/planner-ai");
    const sch = schemaFor(["2026-11-30", "2026-12-01"]) as { properties: { days: { required: string[]; additionalProperties: boolean } } };
    expect(sch.properties.days.required).toEqual(["2026-11-30", "2026-12-01"]);
    expect(sch.properties.days.additionalProperties).toBe(false);
  });
  it("plans from a date-keyed answer", async () => {
    const list = goodDays() as { date: string }[];
    const keyed = Object.fromEntries(list.map(({ date, ...d }) => [date, d]));
    const asList = await planWithClaude(new FakeLlm([json(list as never)]), req(), { maxRetries: 0 });
    const asKeyed = await planWithClaude(new FakeLlm([JSON.stringify({ days: keyed, summary: "Two weeks of steady base." })]), req(), { maxRetries: 0 });
    expect(asKeyed.source).toBe("claude");
    expect(asKeyed.plan.map((s) => [s.date, s.libraryId])).toEqual(asList.plan.map((s) => [s.date, s.libraryId]));
  });
});
