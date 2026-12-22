import { addDays, buildSkeleton, type PlannedSessionInput, range, type ValidationContext } from "@coach/core";
import { describe, expect, it } from "vitest";
import { textHistory } from "../src/coach-handler";
import { acceptProposal, type ChatLlm, type ChatMessage, type ChatReply, type CoachDeps, type CoachStore, coachTurn, type Proposal, unmatchedNumbers } from "../src/coach";
import { commitPlanChange } from "../src/commit";
import type { IntervalsClient, IntervalsEvent } from "../src/intervals";
import { MemoryStore } from "../src/store";

const TODAY = "2026-11-30";
const sk = buildSkeleton({ goal: "ftp", start: TODAY, hours: 11 });
const TEMPLATE = [75, 90, 90, 90, 60, 240, 180];
const flags: { kind: "ill" | "injured" | "pain"; startedAt: string }[] = [];
const ctx = (): ValidationContext => ({
  today: TODAY,
  skeleton: sk,
  availability: Object.fromEntries(range(sk[0]!.start, 90).map((d, i) => [d, TEMPLATE[i % 7]!])),
  gymDays: [],
  events: [],
  healthFlags: [...flags],
  history: [],
  ctl: 58,
  atl: 64,
});

class MemCoach implements CoachStore {
  proposals: Proposal[] = [];
  health: string[] = [];
  async saveProposal(p: Proposal) {
    this.proposals.push({ ...p, id: this.proposals.length + 1 });
    return this.proposals.length;
  }
  async getProposal(id: number) {
    return this.proposals[id - 1] ?? null;
  }
  async setProposalStatus(id: number, status: Proposal["status"]) {
    this.proposals[id - 1]!.status = status;
  }
  async addHealthFlag(kind: string) {
    this.health.push(kind);
  }
  async recentRides() {
    return [{ date: "2026-11-28", minutes: 93, load: 98, execution_score: 88, reps: [{ avg_w: 412, target: "402-413 W", in_range: true }] }];
  }
}

function deps(store = new MemoryStore(), coach = new MemCoach()): CoachDeps & { writes: IntervalsEvent[][] } {
  const writes: IntervalsEvent[][] = [];
  return {
    writes,
    store,
    intervals: {} as IntervalsClient,
    writer: { upsertEvents: async (e: IntervalsEvent[]) => (writes.push(e), e.map((x, i) => ({ ...x, id: i + 1 }))), deleteEvent: async () => undefined } as unknown as CoachDeps["writer"],
    rider: async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx }),
    today: () => TODAY,
    now: () => 0,
    coachStore: coach,
    weightKg: 90,
  };
}

/** Scripted model: each entry is one reply. */
class Script implements ChatLlm {
  seen: unknown[][] = [];
  constructor(private readonly replies: ChatReply["content"][]) {}
  async send(_s: { stable: string; context: string }, messages: { role: string; content: unknown }[]): Promise<ChatReply> {
    this.seen.push(messages.map((m) => m.content));
    const content = this.replies[this.seen.length - 1] ?? [{ type: "text", text: "Done." }];
    return { content, stopReason: content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn", model: "claude-sonnet-5-5", usage: { input: 5000, output: 300, cacheRead: 4000, cacheWrite: 0 } };
  }
}

const tool = (name: string, input: Record<string, unknown>, id = `t_${name}`) => ({ type: "tool_use", id, name, input });
const text = (t: string) => ({ type: "text", text: t });

async function seedPlan(d: ReturnType<typeof deps>) {
  const plan: (PlannedSessionInput & { reason: string })[] = [
    { date: addDays(TODAY, 1), slot: "morning" as const, libraryId: "threshold-3x12", params: { reps: 2 }, reason: "Key" },
    { date: addDays(TODAY, 2), slot: "morning" as const, libraryId: "z2-endurance", params: { minutes: 90 }, reason: "Endurance" },
    { date: addDays(TODAY, 5), slot: "morning" as const, libraryId: "long-ride", params: { minutes: 210 }, reason: "Long" },
  ];
  await commitPlanChange(d.store, d.writer, { plan, from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "seed", approvedBy: "planner" });
}

describe("coach chat", () => {
  it("answers from tool data with no unmatched numbers", async () => {
    const d = deps();
    const llm = new Script([[tool("get_recent_rides", { days: 7 })], [text("Saturday's 4 × 8 scored 88; rep 1 was 412 W against 402-413 W.")]]);
    const t = await coachTurn(llm, d, [], "How did Saturday go?", "Today is 2026-11-30.");
    expect(t.text).toContain("88");
    expect(t.unmatched).toEqual([]);
    expect(llm.seen[1]!.at(-1)).toEqual([expect.objectContaining({ type: "tool_result", tool_use_id: "t_get_recent_rides" })]);
  });

  it("flags numbers it can't trace to data", async () => {
    const d = deps();
    const llm = new Script([[text("Your VO2max power is about 455 W.")]]);
    const t = await coachTurn(llm, d, [], "What's my VO2 power?", "FTP 390 W");
    expect(t.unmatched).toEqual(["455"]);
  });

  it("creates a validated proposal, and Accept writes it through the commit path", async () => {
    const d = deps();
    await seedPlan(d);
    const wed = addDays(TODAY, 2);
    const llm = new Script([
      [tool("propose_change", { summary: "Swap Wednesday for 50 min tempo.", changes: [{ date: wed, session: "tempo", params: [{ name: "reps", value: 3 }, { name: "rep_min", value: 10 }], slot: "morning", reason: "Short on time" }] })],
      [text("I've proposed tempo for Wednesday. Accept it on the card.")],
    ]);
    const t = await coachTurn(llm, d, [], "Only 50 mins tomorrow", "ctx");
    expect(t.proposals).toEqual([1]);
    const before = d.writes.length;
    const r = await acceptProposal(d, 1);
    expect(r.ok).toBe(true);
    expect(d.writes.length).toBe(before + 1);
    expect(d.writes.at(-1)![0]!.name).toBe("Tempo");
    expect((d.coachStore as MemCoach).proposals[0]!.status).toBe("accepted");
  });

  it("returns rule failures to the model instead of creating a proposal", async () => {
    const d = deps();
    await seedPlan(d);
    const llm = new Script([
      [tool("propose_change", { summary: "Back-to-back", changes: [{ date: addDays(TODAY, 2), session: "vo2-5x4", params: [], slot: "morning", reason: "More" }] })],
      [text("That would put two hard days back to back, which breaks rule 7. I've kept your plan.")],
    ]);
    const t = await coachTurn(llm, d, [], "Make Wednesday hard too", "ctx");
    expect(t.proposals).toEqual([]);
    const toolResult = JSON.parse((llm.seen[1]!.at(-1) as { content: string }[])[0]!.content);
    expect(toolResult.ok).toBe(false);
    expect(toolResult.failures.join(" ")).toContain("Rule 7");
  });

  it("refuses to accept a proposal once the plan has moved on", async () => {
    const d = deps();
    await seedPlan(d);
    const llm = new Script([[tool("propose_change", { summary: "Rest Wednesday", changes: [{ date: addDays(TODAY, 2), session: "rest", params: [], slot: "morning", reason: "Tired" }] })], [text("Proposed.")]]);
    await coachTurn(llm, d, [], "I'm tired", "ctx");
    await commitPlanChange(d.store, d.writer, { plan: [{ date: addDays(TODAY, 3), slot: "morning", libraryId: "z2-endurance", params: { minutes: 60 }, reason: "x" }], from: TODAY, to: addDays(TODAY, 13), ctx: ctx(), reason: "nightly", approvedBy: "planner" });
    const r = await acceptProposal(d, 1);
    expect(r.ok).toBe(false);
    expect((d.coachStore as MemCoach).proposals[0]!.status).toBe("stale");
  });

  it("records illness through flag_health", async () => {
    const d = deps();
    const llm = new Script([[tool("flag_health", { kind: "ill", note: "Cold" })], [text("Logged. No load increases until you're clear.")]]);
    await coachTurn(llm, d, [], "Got a cold", "ctx");
    expect((d.coachStore as MemCoach).health).toEqual(["ill"]);
  });
});

describe("unmatchedNumbers", () => {
  it("allows rounding, W/kg and % change derived from listed numbers", () => {
    const src = ['{"ftp_w":390,"weight_kg":90,"ctl":58}'];
    expect(unmatchedNumbers("FTP 390 W is 4.33 W/kg; fitness 58.", src)).toEqual([]);
    expect(unmatchedNumbers("That's 4.3 W/kg", src)).toEqual([]);
    expect(unmatchedNumbers("Target 405 W next block", src)).toEqual(["405"]);
  });
  it("ignores dates, clock times and small counts", () => {
    expect(unmatchedNumbers("On 2026-12-01 at 07:30 do 3 reps", [])).toEqual([]);
  });
});

describe("return to training through chat", () => {
  const flagged = () => {
    const d = deps();
    const off = [{ kind: "injured" as const, startedAt: addDays(TODAY, -21) }];
    let cleared = false;
    const hist = range(addDays(TODAY, -42), 42).map((date) => ({ date, tss: 0, minutes: 0, hadKey: false }));
    const c = (flags: ValidationContext["healthFlags"]) => () => ({ ...ctx(), healthFlags: flags, history: hist, ctl: 40, atl: 20 });
    d.rider = async () => ({ ftp: 390, maxHr: 179, goal: "ftp", skeleton: sk, ctx: c(cleared ? off.map((f) => ({ ...f, clearedAt: TODAY })) : off) }) as never;
    d.returning = { rider: async () => ({ ftp: 390, goal: "ftp", skeleton: sk, ctx: c(off.map((f) => ({ ...f, clearedAt: TODAY }))) }) as never, save: async () => void (cleared = true) };
    return { d, isCleared: () => cleared };
  };

  it("shows a card, changes nothing until it's accepted, then starts with an easy week", async () => {
    const { d, isCleared } = flagged();
    const llm = new Script([[tool("propose_return", {})], [text("Here's a gradual way back. Accept it when you're happy.")]]);
    const r = await coachTurn(llm, d, [], "The physio has cleared me. I'm ready to start again.", "ctx");
    expect(r.proposals).toEqual([1]);
    expect(isCleared()).toBe(false);
    expect(d.writes).toHaveLength(0);
    const a = await acceptProposal(d, 1);
    expect(a.ok).toBe(true);
    expect(isCleared()).toBe(true);
    const week = (await d.store.sessionsBetween(TODAY, addDays(TODAY, 6))).filter((s) => s.status === "planned");
    expect(week.length).toBeGreaterThanOrEqual(3);
    expect(week.every((s) => ["z2-endurance", "recovery-spin"].includes(s.libraryId))).toBe(true);
    expect(week.reduce((t, s) => t + (s.params.minutes ?? 0), 0)).toBeLessThan(400);
  });

  it("says so when nothing is flagged", async () => {
    const d = deps();
    const r = await coachTurn(new Script([[tool("propose_return", {})], [text("You're not marked as injured.")]]), d, [], "I'm better", "ctx");
    expect(r.proposals).toEqual([]);
  });

  it("flagging re-plans straight away", async () => {
    const d = deps();
    await coachTurn(new Script([[tool("flag_health", { kind: "ill", note: "cold" })], [text("Rest up.")]]), d, [], "I've got a cold", "ctx");
    expect((await d.store.jobs()).some((j) => j.kind === "plan-horizon")).toBe(true);
  });
});

describe("chat history", () => {
  it("keeps what was said and drops old tool results", () => {
    const h = textHistory([
      { role: "user", content: "How's my week?" },
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "get_plan", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "a", content: "x".repeat(5000) }] },
      { role: "assistant", content: [{ type: "text", text: "Two hard sessions." }] },
      { role: "user", content: "unanswered" },
    ] as ChatMessage[]);
    expect(h).toEqual([{ role: "user", content: "How's my week?" }, { role: "assistant", content: "Two hard sessions." }]);
  });
});
