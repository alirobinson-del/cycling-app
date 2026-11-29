import { analyseRide, buildSession } from "@coach/core";
import { describe, expect, it } from "vitest";
import { debriefFacts, fillDebrief, rulesVerdict, writeVerdict } from "../src/debrief";
import type { LlmReply, PlannerLlm } from "../src/planner-ai";

const plan = buildSession("threshold-4x8");
function ride(reps: number[]) {
  const watts: number[] = [];
  let r = 0;
  for (const b of plan.blocks) for (let i = 0; i < b.repeat; i++) for (const s of b.steps) {
    const work = !/warm|cool/i.test(b.title ?? "") && (s.lowPct + s.highPct) / 2 >= 76;
    for (let t = 0; t < s.durationS; t++) watts.push(work ? reps[r]! : 180);
    if (work) r++;
  }
  return analyseRide({ watts }, plan, { ftp: 390 });
}
const facts = ride([412, 409, 404, 380]);
const llm = (text: string, stop = "end_turn"): PlannerLlm => ({ send: async (): Promise<LlmReply> => ({ content: [], text, stopReason: stop, model: "claude-haiku-5-5", usage: { input: 800, output: 120, cacheRead: 0, cacheWrite: 0 } }) });

describe("debrief verdicts", () => {
  it("builds quotable facts", () => {
    const f = debriefFacts(facts, "threshold-4x8", 8);
    expect(f.rep4_w).toBe("380 W");
    expect(f.reps_in_range).toBe("3");
    expect(f.fade_pct).toBe("7.8%");
    expect(f.rpe).toBe("8");
  });

  it("fills placeholders and rejects typed numbers or unknown keys", () => {
    const f = debriefFacts(facts, "threshold-4x8");
    expect(fillDebrief("Rep four sagged to {rep4_w}.", f)).toBe("Rep four sagged to 380 W.");
    expect(fillDebrief("Rep 4 sagged.", f)).toBeNull();
    expect(fillDebrief("Peak was {vo2_power}.", f)).toBeNull();
  });

  it("uses Claude's verdict when it follows the rules", async () => {
    const v = await writeVerdict(llm(JSON.stringify({ summary: "{reps_in_range} of {reps_planned} reps landed.", insight: "You faded by {fade_pct} from {first_rep_w}.", next_time: "Open at the bottom of {rep1_target}." })), facts, "threshold-4x8", undefined);
    expect(v).toEqual({ summary: "3 of 4 reps landed.", insight: "You faded by 7.8% from 412 W.", nextTime: "Open at the bottom of 402-413 W.", source: "claude" });
  });

  it("falls back to the rules verdict on invented numbers, refusals or no model", async () => {
    expect((await writeVerdict(llm(JSON.stringify({ summary: "Your VO2 is 460 W.", insight: "x", next_time: "y" })), facts, "threshold-4x8", undefined)).source).toBe("rules");
    expect((await writeVerdict(llm("", "refusal"), facts, "threshold-4x8", undefined)).source).toBe("rules");
    expect((await writeVerdict(null, facts, "threshold-4x8", undefined)).source).toBe("rules");
  });

  it("rules verdict names the fade", () => {
    expect(rulesVerdict(facts).insight).toContain("412 W to 380 W");
  });
});

describe("debrief facts for sprints", () => {
  it("sprints are given as all-out efforts with a floor, and no fade figure", () => {
    const rep = (avgW: number, peak: number) => ({ index: 0, targetLowW: 585, targetHighW: 780, durationS: 10, startS: 0, avgW, peak3sW: peak, inRange: true, matchedBy: "auto" as const });
    const f = { durationS: 13800, hasPower: true, avgW: 210, reps: [rep(517, 576), rep(1007, 1095)], plannedReps: 6, bests: {}, flags: [], sessionScore: 8.3 };
    const out = debriefFacts(f, "z2-sprint-touches");
    expect(out.rep2_target).toBe("at least 585 W, all out");
    expect(out.rep2_w).toBe("1095 W peak");
    expect(out.fade_pct).toBeUndefined();
    expect(out.score).toBe("8.3 out of 10");
  });
});
