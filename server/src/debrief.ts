// Post-ride debrief verdicts (spec 4.8). Facts come from the analysis; Claude (Haiku) writes
// the words with {placeholders} that the app fills, so no number can be invented. If the model
// is unavailable or breaks the rules, a deterministic verdict is used instead.

import { LIBRARY_BY_ID, PURPOSE, type RideFacts } from "@coach/core";
import type { LlmReply, LlmTurn, PlannerLlm } from "./planner-ai";

export interface Verdict {
  summary: string;
  insight: string;
  nextTime: string;
  source: "claude" | "rules";
}

/** Flat facts the verdict may quote, keyed by placeholder name. */
export function debriefFacts(f: RideFacts, plannedId: string | null, rpe?: number): Record<string, string> {
  const out: Record<string, string> = {
    duration_min: String(Math.round(f.durationS / 60)),
    session: plannedId ? (LIBRARY_BY_ID[plannedId]?.name ?? plannedId) : "unstructured ride",
  };
  if (f.avgW !== undefined) out.avg_w = `${f.avgW} W`;
  if (f.sessionScore !== undefined) {
    out.score = `${f.sessionScore} out of 10`;
    if (f.scoreNote) out.score_reason = f.scoreNote;
  } else if (f.executionScore !== undefined) out.score = `${f.executionScore} out of 100`;
  if (f.plannedReps) {
    out.reps_planned = String(f.plannedReps);
    out.reps_done = String(f.reps.length);
    out.reps_in_range = String(f.reps.filter((r) => r.inRange).length);
  }
  // Sprints are all-out efforts with a floor, judged on peak power; give them as such, or the
  // writer reads 1,000 W against "585-780 W" as overcooked.
  const sprints = f.reps.length > 0 && f.reps.every((r) => r.durationS < 30);
  f.reps.forEach((r, i) => {
    out[`rep${i + 1}_w`] = r.durationS < 30 ? `${r.peak3sW} W` : `${r.avgW} W`; // sprints: 3 s peak
    out[`rep${i + 1}_target`] = r.durationS < 30 ? `at least ${r.targetLowW} W, all out` : `${r.targetLowW}-${r.targetHighW} W`;
  });
  if (f.reps.length >= 2 && !sprints) {
    const first = f.reps[0]!.avgW;
    const last = f.reps.at(-1)!.avgW;
    out.first_rep_w = `${first} W`;
    out.last_rep_w = `${last} W`;
    out.fade_pct = `${Math.round(((first - last) / first) * 1000) / 10}%`;
  }
  if (f.decouplingPct !== undefined) out.hr_drift = `${f.decouplingPct}%`;
  for (const [d, w] of Object.entries(f.bests)) out[`best_${d}s_w`] = `${w} W`;
  if (rpe) out.rpe = String(rpe);
  if (f.combinedFrom && f.combinedFrom.length > 1) out.uploads = String(f.combinedFrom.length);
  if (f.extraTo !== undefined) out.ride_type = "extra ride that day (commute or easy spin), not the planned session";
  return out;
}

export function rulesVerdict(f: RideFacts): Verdict {
  if (!f.hasPower) return { summary: "No power data, so no execution score for this ride.", insight: "Heart rate only.", nextTime: "Check the power meter battery and zero-offset before your next key session.", source: "rules" };
  if (f.extraTo !== undefined) {
    return {
      summary: `Extra ride: ${Math.round(f.durationS / 60)} minutes at an average of ${f.avgW} W.`,
      insight: "Counted for time and load, not scored against the planned session.",
      nextTime: "Keep commutes easy so they don't take anything from the session.",
      source: "rules",
    };
  }
  if (!f.plannedReps) {
    return {
      summary: `${f.sessionScore !== undefined ? `Session score ${f.sessionScore}/10: ${f.scoreNote ?? "as planned"}. ` : ""}${Math.round(f.durationS / 60)} minutes at an average of ${f.avgW} W${f.combinedFrom && f.combinedFrom.length > 1 ? `, across ${f.combinedFrom.length} uploads` : ""}.`,
      insight: f.decouplingPct !== undefined ? `Heart rate drifted ${f.decouplingPct}% against power across the ride.` : "Credited for the time and load it added.",
      nextTime: "Keep easy days genuinely easy so the key sessions land.",
      source: "rules",
    };
  }
  const missed = f.reps.filter((r) => !r.inRange);
  const first = f.reps[0];
  const last = f.reps.at(-1);
  if (missed.length === 0 && f.reps.length === f.plannedReps)
    return { summary: `${f.sessionScore !== undefined ? `Session score ${f.sessionScore}/10. ` : ""}All ${f.plannedReps} reps landed in range.${(() => {
      const rest = (f.scoreNote ?? "").split("; ").filter((x) => x && !/efforts on target|as planned/.test(x));
      return rest.length ? ` ${rest.join("; ").replace(/^./, (c) => c.toUpperCase())}.` : "";
    })()}`, insight: f.reps.every((r) => r.durationS < 30)
        ? `Sprints peaked between ${Math.min(...f.reps.map((r) => r.peak3sW))} and ${Math.max(...f.reps.map((r) => r.peak3sW))} W.`
        : `Reps varied by ${Math.round((f.repCv ?? 0) * 1000) / 10}%${(f.repCv ?? 0) <= 0.04 ? ": even pacing" : ": pace the reps more evenly"}.`, nextTime: "Same targets next time; the plan steps up after two clean sessions.", source: "rules" };
  return {
    summary: `${f.sessionScore !== undefined ? `Session score ${f.sessionScore}/10: ` : ""}${f.reps.filter((r) => r.inRange).length} of ${f.plannedReps} reps in range.`,
    insight: first && last && first.avgW > last.avgW ? `You faded from ${first.avgW} W to ${last.avgW} W across the set, which usually means an over-eager first rep.` : "Some reps missed the target band.",
    nextTime: first ? `Hold ${first.targetLowW} W for the first two minutes of each rep, then build.` : "Start each rep at the bottom of the range.",
    source: "rules",
  };
}

export function recoveryVerdict(f: RideFacts, health: "off" | "returning"): Verdict {
  const what = `${Math.round(f.durationS / 60)} minutes${f.avgW !== undefined && f.hasPower ? ` at an average of ${f.avgW} W` : ""}.`;
  return health === "off"
    ? { summary: what, insight: "Not scored: you're recovering, so it counts for time and load only.", nextTime: "Keep it easy, and stop if anything hurts. Tell the coach when you're ready to train again.", source: "rules" }
    : { summary: what, insight: "You're easing back in, so finishing comfortably matters more than the numbers.", nextTime: "If it hurt, or left you unusually tired the next day, tell the coach before the plan steps up.", source: "rules" };
}

const SYSTEM = `You write a short post-ride debrief for an amateur road and time-trial cyclist. British English, blunt, specific, no cheerleading.
You get a JSON object of facts. Write three fields:
- summary: one sentence on how the ride went against its purpose (the purpose and goal keys say what it was for).
- insight: one sentence with the single most useful observation from the facts.
- next_time: one concrete action for the next similar session. Never suggest a different workout or more intensity than planned; the plan decides that.
If ride_type is present, this was an extra ride (a commute or easy spin), not the planned session: say so and judge it only as easy riding. If uploads is present, the session was ridden across several uploads (e.g. the head unit stopped); treat them as one ride and don't call it short.
Numbers: never type a number yourself. Insert facts by writing their key in braces, e.g. {rep4_w} or {score}. Only use keys that are present. Words like "two" or "first" are fine.`;

const SCHEMA = {
  type: "object",
  properties: { summary: { type: "string" }, insight: { type: "string" }, next_time: { type: "string" } },
  required: ["summary", "insight", "next_time"],
  additionalProperties: false,
};

/** Fill {keys}; reject unknown keys or any digit typed outside a placeholder. */
export function fillDebrief(text: string, facts: Record<string, string>): string | null {
  const keys = [...text.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1]!);
  if (keys.some((k) => !(k in facts))) return null;
  if (/\d/.test(text.replace(/\{[a-z0-9_]+\}/g, ""))) return null;
  return text.replace(/\{([a-z0-9_]+)\}/g, (_m, k: string) => facts[k]!);
}

export async function writeVerdict(
  llm: PlannerLlm | null,
  f: RideFacts,
  plannedId: string | null,
  rpe: number | undefined,
  about: { goal?: string; health?: "off" | "returning" | null } = {},
  logUsage?: (u: LlmReply["usage"] & { model: string }) => Promise<void> | void,
): Promise<Verdict> {
  // Recovering or easing back: no score, no advice to go harder, and no AI call.
  if (about.health) return recoveryVerdict(f, about.health);
  const fallback = rulesVerdict(f);
  if (!llm || !f.hasPower) return fallback;
  const facts = { ...debriefFacts(f, plannedId, rpe), ...(plannedId && PURPOSE[plannedId] ? { purpose: PURPOSE[plannedId]!.short } : {}), ...(about.goal ? { goal: about.goal } : {}) };
  const turns: LlmTurn[] = [{ role: "user", content: JSON.stringify(facts) }];
  try {
    const reply = await llm.send(SYSTEM, turns, { effort: "low", schema: SCHEMA });
    await logUsage?.({ model: reply.model, ...reply.usage });
    if (reply.stopReason !== "end_turn") return fallback;
    const j = JSON.parse(reply.text) as { summary: string; insight: string; next_time: string };
    const summary = fillDebrief(j.summary, facts);
    const insight = fillDebrief(j.insight, facts);
    const nextTime = fillDebrief(j.next_time, facts);
    if (!summary || !insight || !nextTime) return fallback;
    return { summary, insight, nextTime, source: "claude" };
  } catch {
    return fallback;
  }
}
