import { addDays, buildSkeleton, range, type ValidationContext } from "@coach/core";
import { describe, expect, it } from "vitest";
import { fillReason, type LlmReply, type LlmTurn, planWithClaude, type PlannerLlm, type PlanRequest } from "../src/planner-ai";
import { type Deps, runOne } from "../src/jobs";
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
    expect(tue.reason).toBe("Week 1 of 12; keeps you fresh at form -2.");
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

  it("rejects invented numbers in reasons", async () => {
    const llm = new FakeLlm([json(goodDays(() => "Your FTP is 412 W so go hard."))]);
    const out = await planWithClaude(llm, req(), { maxRetries: 0 });
    expect(out.source).toBe("default");
    expect(out.source === "default" && out.why).toContain('number "412"');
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
    expect(out.plan.find((p) => p.date === addDays(TODAY, 13))!.libraryId).toBe("z2-endurance");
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
    expect(writes[0]![0]!.description).toContain("Week 1 of 12");
    expect(store.usage).toHaveLength(1);
    expect(store.usage[0]!.costGbp).toBeGreaterThan(0);
    expect((await store.changes())[0]!.reason).toBe("Two key sessions a week, long ride on Saturday.");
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
});
