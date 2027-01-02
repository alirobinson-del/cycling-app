// Coach chat (spec 4.7). Claude reads data through tools and can only PROPOSE plan changes;
// the validator checks each proposal before the rider sees it, and nothing is written until
// the rider taps Accept (commitPlanChange re-validates and checks the plan hasn't moved on).

import type { MoveView } from "./advance";
import { activeFlag, addDays, range, returnRamp, stageMinutes, stageOn, buildSession, describeWorkout, LIBRARY, LIBRARY_BY_ID, type PlannedSessionInput, validate, blockOf } from "@coach/core";
import { commitPlanChange } from "./commit";
import type { Deps } from "./jobs";
import { planWithRules } from "./planner-ai";
import type { Rider } from "./rider";
import type { StoredSession } from "./store";

// ---------- LLM boundary ----------

export interface ChatLlm {
  send(system: { stable: string; context: string }, messages: ChatMessage[], tools: ToolDef[]): Promise<ChatReply>;
}
export interface ChatMessage {
  role: "user" | "assistant";
  content: string | unknown[];
}
export interface ChatReply {
  content: Block[];
  stopReason: string;
  model: string;
  usage: { input: number; output: number; cacheRead: number; cacheWrite: number };
}
export type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } | { type: string; [k: string]: unknown };
export interface ToolDef {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

// ---------- Prompt and tools ----------

export const COACH_SYSTEM = `You are the rider's cycling coach inside their training app: a blunt, evidence-led sports scientist. British English. Short paragraphs, plain words, no cheerleading.

Rules you never break:
- Every number you state must come from a tool result or the context block. If you estimate something, say "estimate, not measured". Never invent watts, heart rates, fitness scores or dates.
- You cannot change the plan yourself. To change it, call propose_change; the app checks it against the training rules and shows the rider a before-and-after card with Accept and Keep original. Never say a change has been made; say you've proposed it.
- If propose_change comes back with rule failures, fix the proposal and try again, or explain plainly why the request can't be done safely.
- Hold firm on safety limits even if the rider pushes. Say which rule and why, briefly.
- If the rider reports a new illness, injury or pain, call flag_health straight away. The plan becomes rest until they're ready.
- When a flagged rider says they're better, ready or cleared, call propose_return: the app builds a graded return and shows it as a card to accept. First, if it was a crash with a head injury, a broken bone, surgery, chest symptoms or a fever in the last few days, ask whether a doctor or physio has cleared them, and only propose the return once they say yes. If they're unsure or still in pain, don't propose it. Never tell them they are medically fit.
- If they say they've been riding without recording it and the plan is behind them, you can't move the plan on: tell them to use "I'm further on than this" on the Plan tab, which counts that riding and shows the new fortnight before anything changes.
- During a graded return, don't propose anything harder or longer than the return allows.
- Be honest about evidence strength: say when something rests on weak evidence or coaching practice.
- Keep replies under about 120 words unless the rider asks for detail.

Session library you may propose (id: system, evidence, params; use these ids only):
${LIBRARY.map((e) => `- ${e.id}: ${e.energySystem}${e.isKey ? " key" : ""}, ${e.evidenceGrade}; ${Object.entries(e.params).map(([k, p]) => `${k} ${p.min}-${p.max}`).join(", ") || "none"}`).join("\n")}`;

const paramsSchema = { type: "array", items: { type: "object", properties: { name: { type: "string" }, value: { type: "number" } }, required: ["name", "value"], additionalProperties: false } };

export const COACH_TOOLS: ToolDef[] = [
  { name: "get_plan", description: "The planned sessions from today for the next N days (max 14), with descriptions and whether each is already on the Bolt (committed) or a draft.", input_schema: { type: "object", properties: { days: { type: "integer" } }, required: ["days"], additionalProperties: false } },
  { name: "get_recent_rides", description: "Rides from the last N days (max 42) with load, and analysis where available: execution score, reps against target, power bests, flags.", input_schema: { type: "object", properties: { days: { type: "integer" } }, required: ["days"], additionalProperties: false } },
  { name: "get_fitness", description: "Current FTP, weight, fitness (CTL), fatigue (ATL), form (CTL minus ATL), the block's goal, week number and week type.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  {
    name: "propose_change",
    description: "Propose changes to specific dates in the 14-day plan. Each change replaces that date's session, or makes it a rest day with session 'rest'. The app validates the whole fortnight and returns either a proposal id (shown to the rider as a card) or the rule failures to fix.",
    input_schema: {
      type: "object",
      properties: {
        summary: { type: "string", description: "One sentence the rider sees on the card." },
        changes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              date: { type: "string", format: "date" },
              session: { type: "string", enum: [...LIBRARY.map((e) => e.id), "rest"] },
              params: paramsSchema,
              slot: { type: "string", enum: ["morning", "evening", "commute"] },
              reason: { type: "string" },
            },
            required: ["date", "session", "params", "slot", "reason"],
            additionalProperties: false,
          },
        },
      },
      required: ["summary", "changes"],
      additionalProperties: false,
    },
  },
  { name: "propose_return", description: "For a rider who is flagged ill, injured or in pain and says they're ready to train again: propose a graded return, built by the app from how long they were off. Shows a card; accepting it clears the flag and starts the return. Takes no input.", input_schema: { type: "object", properties: {}, additionalProperties: false } },
  { name: "flag_health", description: "Record that the rider is ill, injured or in pain. The plan becomes rest, and FTP rises stop, until they are ready to return.", input_schema: { type: "object", properties: { kind: { type: "string", enum: ["ill", "injured", "pain"] }, note: { type: "string" } }, required: ["kind", "note"], additionalProperties: false } },
];

// ---------- Tool execution ----------

export interface Proposal {
  id?: number;
  summary: string;
  plan: (PlannedSessionInput & { reason: string })[];
  changedDates: string[];
  expectedBefore: StoredSession[];
  status: "pending" | "accepted" | "kept" | "stale" | "failed";
  /** A return to training rather than a change to some days. */
  kind?: "change" | "return";
}

export interface CoachStore {
  saveProposal(p: Proposal): Promise<number>;
  getProposal(id: number): Promise<Proposal | null>;
  setProposalStatus(id: number, status: Proposal["status"]): Promise<void>;
  addHealthFlag(kind: string, note: string, date: string): Promise<void>;
  recentRides(days: number): Promise<unknown[]>;
}

export interface CoachDeps extends Deps {
  /** The rider as they'd be if cleared to train today; and saving that clearance. */
  returning?: { rider: () => Promise<Pick<Rider, "ftp" | "goal" | "skeleton" | "ctx">>; save: () => Promise<void> };
  /** Moving ahead in the plan (advance.ts): the rider under a changed view, and saving the move. */
  moving?: {
    rider: (view: MoveView) => Promise<Pick<Rider, "ftp" | "goal" | "skeleton" | "ctx">>;
    hasRace: () => Promise<boolean>;
    save: (view: MoveView, label: string) => Promise<void>;
    /** After each week back: what's been answered, whether today is ridden, and saving the answer. */
    checks: () => Promise<{ answered: string[]; movedOn: string | null }>;
    riddenToday: () => Promise<boolean>;
    /** The block can start a week later: no race, and it stays in the present. */
    canDelay: () => Promise<boolean>;
    saveCheck: (view: MoveView | null, weekEnd: string, answer: string) => Promise<void>;
    last: () => Promise<{ view: MoveView; undo: () => Promise<void> } | null>;
  };
  coachStore: CoachStore;
  weightKg: number;
}

async function runTool(name: string, input: Record<string, unknown>, d: CoachDeps, proposals: number[]): Promise<unknown> {
  const today = d.today();
  const rider = await d.rider();
  if (name === "get_plan") {
    const days = Math.max(1, Math.min(14, Number(input.days) || 7));
    const s = await d.store.sessionsBetween(today, addDays(today, days - 1));
    return s
      .filter((x) => x.status !== "swapped")
      .map((x) => ({ date: x.date, session: x.libraryId, name: LIBRARY_BY_ID[x.libraryId]?.name, what: describeWorkout(buildSession(x.libraryId, x.params), rider.ftp).headline, key: x.isKey, on_bolt: x.horizonState === "committed", reason: x.reason }));
  }
  if (name === "get_recent_rides") return d.coachStore.recentRides(Math.max(1, Math.min(42, Number(input.days) || 14)));
  if (name === "get_fitness") {
    const c = rider.ctx(today);
    const wk = rider.skeleton.find((w) => today >= w.start && today <= addDays(w.start, 6));
    return { ftp_w: rider.ftp, weight_kg: d.weightKg, w_per_kg: Math.round((rider.ftp / d.weightKg) * 100) / 100, ctl: Math.round(c.ctl), atl: Math.round(c.atl), form: Math.round(c.ctl - c.atl), goal: rider.goal, week_no: wk?.weekNo ?? null, weeks_total: blockOf(rider.skeleton, c.today).length, block_no: wk?.blockNo ?? 1, week_type: wk?.type ?? null, health_flag: activeFlag(c.healthFlags) ?? null, ...(returnRamp(c.healthFlags, today) ? { graded_return: describeReturn(c, rider.skeleton) } : {}) };
  }
  if (name === "flag_health") {
    await d.coachStore.addHealthFlag(String(input.kind), String(input.note ?? ""), today);
    await d.store.enqueue("plan-horizon", { full: true }, { dedupeKey: `flag:${today}:${String(input.kind)}` });
    return { ok: true, effect: "The plan becomes rest within a minute or two. When they're ready, they tell you here or tap I'm ready to ride on Today." };
  }
  if (name === "propose_return") {
    const p = await planReturn(d);
    if (!p.ok) return p;
    const id = await d.coachStore.saveProposal(p.proposal);
    proposals.push(id);
    return { ok: true, proposal_id: id, shown_to_rider: true, outline: p.outline };
  }
  if (name === "propose_change") {
    const to = addDays(today, 13);
    const before = await d.store.sessionsBetween(today, to);
    const current = before.filter((s) => s.status !== "swapped").map((s) => ({ date: s.date, slot: s.slot, libraryId: s.libraryId, params: s.params, reason: s.reason }));
    const changes = (input.changes as { date: string; session: string; params: { name: string; value: number }[]; slot: PlannedSessionInput["slot"]; reason: string }[]) ?? [];
    const bad = changes.filter((c) => c.date < today || c.date > to).map((c) => c.date);
    if (bad.length) return { ok: false, failures: [`Dates outside the 14-day plan: ${bad.join(", ")}`] };
    const changed = new Set(changes.map((c) => c.date));
    const plan = [
      ...current.filter((s) => !changed.has(s.date)),
      ...changes.filter((c) => c.session !== "rest").map((c) => ({ date: c.date, slot: c.slot, libraryId: c.session, params: Object.fromEntries(c.params.map((p) => [p.name, p.value])), reason: c.reason })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    const v = validate(plan, rider.ctx(today));
    const failures = v.findings.filter((f) => f.severity === "fail").map((f) => `Rule ${f.rule}${f.date ? ` (${f.date})` : ""}: ${f.message}`);
    if (failures.length) return { ok: false, failures };
    const id = await d.coachStore.saveProposal({ summary: String(input.summary), plan, changedDates: [...changed], expectedBefore: before, status: "pending" });
    proposals.push(id);
    return { ok: true, proposal_id: id, shown_to_rider: true, warnings: v.findings.filter((f) => f.severity === "warn").map((f) => f.message) };
  }
  return { error: `Unknown tool ${name}` };
}

// ---------- Return to training ----------

/** The graded return in plain words, week by week. */
export function describeReturn(ctx: Parameters<typeof validate>[1], skeleton: Rider["skeleton"]): { days_off: number; until: string; weeks: string[] } | null {
  const ramp = returnRamp(ctx.healthFlags, ctx.today);
  if (!ramp) return null;
  return {
    days_off: ramp.daysOff,
    until: ramp.until,
    weeks: ramp.stages.map((s, i) => `Week ${i + 1}: up to ${Math.round(stageMinutes(ramp, i, skeleton) / 30) / 2} h, ${s.keys === 0 ? "easy riding only" : s.keys === 1 ? "one controlled hard session" : "two hard sessions"}`),
  };
}

type ReturnPlan = { ok: true; proposal: Proposal; outline: ReturnType<typeof describeReturn>; rider: Pick<Rider, "ftp" | "goal" | "skeleton" | "ctx"> } | { ok: false; message: string };

/** Work out the return, by rule, as it would be if the rider were cleared today. Saves nothing. */
export async function planReturn(d: CoachDeps): Promise<ReturnPlan> {
  const today = d.today();
  if (!activeFlag((await d.rider()).ctx(today).healthFlags)) return { ok: false, message: "No illness or injury is logged, so there's nothing to return from. The plan is running as normal." };
  if (!d.returning) return { ok: false, message: "The return can't be planned here." };
  const rider = await d.returning.rider();
  const ctx = rider.ctx(today);
  const to = addDays(today, 13);
  const before = await d.store.sessionsBetween(today, to);
  const out = planWithRules({ today, goal: rider.goal, skeleton: rider.skeleton, ctx, ftp: rider.ftp, fixed: [], levels: await d.store.levels(today) });
  if (!out.validation.ok) return { ok: false, message: out.validation.findings.find((f) => f.severity === "fail")?.message ?? "No plan fits the rules." };
  const outline = describeReturn(ctx, rider.skeleton);
  const ramp = returnRamp(ctx.healthFlags, today);
  const summary = ramp ? `Return to training over ${ramp.stages.length === 1 ? "a week" : `${ramp.stages.length} weeks`}: ${["easy riding only", "one hard session", "two hard sessions"][ramp.stages[stageOn(ramp, today) ?? 0]!.keys]} to start, then building back.` : "Back to your normal plan.";
  return { ok: true, rider, outline, proposal: { kind: "return", summary, plan: out.plan, changedDates: range(today, 14).filter((x) => out.plan.some((s) => s.date === x)), expectedBefore: before, status: "pending" } };
}

/** The rider says they're ready: commit the graded return, then clear the flag and move the block on.
 * The plan is worked out afresh, so an old card still starts from today. */
export async function startReturn(d: CoachDeps) {
  const p = await planReturn(d);
  if (!p.ok) return { ok: false as const, message: p.message };
  const today = d.today();
  const to = addDays(today, 13);
  const r = await commitPlanChange(d.store, d.writer, { plan: p.proposal.plan, from: today, to, ctx: p.rider.ctx(today), reason: p.proposal.summary, rule: "return to training", approvedBy: "rider", ftp: p.rider.ftp });
  if (!r.ok) return { ok: false as const, message: r.reason === "stale" ? r.message : `The return doesn't pass the training rules: ${r.validation.findings.find((f) => f.severity === "fail")?.message}` };
  await d.returning!.save();
  await d.store.setCursor("horizon_end", to);
  return { ok: true as const, written: r.written, summary: p.proposal.summary, outline: p.outline };
}

// ---------- Number checker (spec 4.7) ----------

const NUM = /-?\d+(?:\.\d+)?/g;

/** Numbers in the reply that can't be traced to the turn's data (with rounding and simple derivations). */
export function unmatchedNumbers(reply: string, sources: string[]): string[] {
  const text = reply.replace(/\d{4}-\d{2}-\d{2}/g, " ").replace(/\b\d{1,2}:\d{2}\b/g, " ");
  const known = [...new Set(sources.flatMap((s) => (s.replace(/\d{4}-\d{2}-\d{2}/g, " ").match(NUM) ?? []).map(Number)))].filter((n) => Number.isFinite(n));
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.51, Math.abs(b) * 0.005);
  const derived: number[] = [];
  const big = known.filter((n) => Math.abs(n) > 1).slice(0, 200);
  for (const a of big) for (const b of big) if (b !== 0 && a !== b) derived.push(a / b, (100 * (a - b)) / b, a - b);
  const out: string[] = [];
  for (const m of text.match(NUM) ?? []) {
    const v = Math.abs(Number(m));
    if (v <= 7) continue; // counts and days of the week
    if (known.some((k) => close(Math.abs(k), v))) continue;
    if (derived.some((k) => Math.abs(Math.abs(k) - v) <= Math.max(0.051, v * 0.01))) continue;
    out.push(m);
  }
  return [...new Set(out)];
}

// ---------- One chat turn ----------

export interface TurnResult {
  text: string;
  proposals: number[];
  unmatched: string[];
  assistantContent: unknown[][]; // every assistant message this turn, unchanged, for history
  toolResults: unknown[];
  /** Tool-result messages, one per assistant tool-use message, in order. */
  toolMessages: unknown[][];
  usage: { model: string; input: number; output: number; cacheRead: number; cacheWrite: number }[];
}

export async function coachTurn(llm: ChatLlm, d: CoachDeps, history: ChatMessage[], userText: string, context: string, maxSteps = 6): Promise<TurnResult> {
  const messages: ChatMessage[] = [...history, { role: "user", content: userText }];
  const result: TurnResult = { text: "", proposals: [], unmatched: [], assistantContent: [], toolResults: [], toolMessages: [], usage: [] };
  // Session names ("4 × 8", "30/15s") are structure, not measurements.
  const sources: string[] = [context, userText, LIBRARY.map((e) => e.name).join(" ")];
  for (let step = 0; step < maxSteps; step++) {
    const reply = await llm.send({ stable: COACH_SYSTEM, context }, messages, COACH_TOOLS);
    result.usage.push({ model: reply.model, ...reply.usage });
    result.assistantContent.push(reply.content);
    messages.push({ role: "assistant", content: reply.content });
    if (reply.stopReason === "refusal") {
      result.text = "I can't help with that one.";
      break;
    }
    const uses = reply.content.filter((b): b is { type: "tool_use"; id: string; name: string; input: Record<string, unknown> } => b.type === "tool_use");
    const text = reply.content.filter((b): b is { type: "text"; text: string } => b.type === "text").map((b) => b.text).join("\n").trim();
    if (reply.stopReason === "schema_enforcement_failed") {
      result.text = "Something went wrong with that answer. Please ask me again.";
      break;
    }
    if (uses.length === 0 || reply.stopReason !== "tool_use") {
      result.text = text;
      break;
    }
    const results = [];
    for (const u of uses) {
      let out: unknown;
      try {
        out = await runTool(u.name, u.input, d, result.proposals);
      } catch (e) {
        out = { error: e instanceof Error ? e.message : String(e) };
      }
      const json = JSON.stringify(out);
      sources.push(json);
      result.toolResults.push(out);
      results.push({ type: "tool_result", tool_use_id: u.id, content: json });
    }
    messages.push({ role: "user", content: results }); // all results in one message
    result.toolMessages.push(results);
    if (step === maxSteps - 1) result.text = text || "I've hit my step limit for this question. Ask me again more specifically.";
  }
  result.unmatched = unmatchedNumbers(result.text, sources);
  return result;
}

/** Accept a proposal: re-validates and refuses if the plan has moved on since it was made. */
export async function acceptProposal(d: CoachDeps, id: number) {
  const p = await d.coachStore.getProposal(id);
  if (!p || p.status !== "pending") return { ok: false as const, message: "This proposal is no longer open." };
  if (p.kind === "return") {
    const r = await startReturn(d);
    await d.coachStore.setProposalStatus(id, r.ok ? "accepted" : "failed");
    return r;
  }
  const today = d.today();
  const rider = await d.rider();
  const r = await commitPlanChange(d.store, d.writer, { plan: p.plan, from: today, to: addDays(today, 13), ctx: rider.ctx(today), reason: p.summary, rule: "chat", approvedBy: "rider", expectedBefore: p.expectedBefore, ftp: rider.ftp });
  if (r.ok) {
    await d.coachStore.setProposalStatus(id, "accepted");
    return { ok: true as const, written: r.written };
  }
  await d.coachStore.setProposalStatus(id, r.reason === "stale" ? "stale" : "failed");
  return { ok: false as const, message: r.reason === "stale" ? r.message : `It no longer passes the training rules: ${r.validation.findings.find((f) => f.severity === "fail")?.message}` };
}
