// Claude implementation of PlannerLlm using the official SDK (spec 6).
import Anthropic from "@anthropic-ai/sdk";
import type { ChatLlm, ChatMessage, ChatReply, ToolDef } from "./coach";
import type { LlmReply, LlmTurn, PlannerLlm } from "./planner-ai";

export const PLANNER_MODEL = "claude-opus-5-5";

/** USD per million tokens (cached 2026-11-03 from the API pricing table). */
const PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};
const USD_TO_GBP = 0.79; // estimate; spend cap is approximate by design

export function costGbp(model: string, u: LlmReply["usage"]): number {
  const p = PRICES[model] ?? PRICES[PLANNER_MODEL]!;
  return ((u.input * p.input + u.output * p.output + u.cacheRead * p.cacheRead + u.cacheWrite * p.cacheWrite) / 1e6) * USD_TO_GBP;
}

export const DEBRIEF_MODEL = "claude-haiku-5-5";

export class AnthropicPlannerLlm implements PlannerLlm {
  private readonly client: Anthropic;
  constructor(
    opts: { apiKey?: string; client?: Anthropic } = {},
    private readonly model = PLANNER_MODEL,
    /** Haiku has no server-side refusal fallback; refusals there fall back to rules in code. */
    private readonly serverFallback = model !== DEBRIEF_MODEL,
  ) {
    this.client = opts.client ?? new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  }

  async send(system: string, turns: LlmTurn[], opts: { effort: "low" | "medium" | "high"; schema: object }): Promise<LlmReply> {
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      // Stable prefix: the system prompt (persona, rules, session library) is cached.
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      messages: turns as Anthropic.Beta.Messages.BetaMessageParam[],
      output_config: { effort: opts.effort, format: { type: "json_schema", schema: opts.schema as Record<string, unknown> } },
      ...(this.serverFallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
    } as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    const u = res.usage;
    return {
      content: res.content as unknown[],
      text,
      stopReason: res.stop_reason ?? "end_turn",
      model: res.model,
      usage: { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
    };
  }
}

export const COACH_MODEL = "claude-sonnet-5-5";

/** Coach chat on Sonnet 5.5 (spec 6): tools, cached stable prompt, refusal fallback. */
export class AnthropicChatLlm implements ChatLlm {
  private readonly client: Anthropic;
  constructor(
    opts: { apiKey?: string; client?: Anthropic } = {},
    private readonly model = COACH_MODEL,
  ) {
    this.client = opts.client ?? new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  }

  async send(system: { stable: string; context: string }, messages: ChatMessage[], tools: ToolDef[]): Promise<ChatReply> {
    const res = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 8000,
      system: [
        { type: "text", text: system.stable, cache_control: { type: "ephemeral" } },
        { type: "text", text: system.context },
      ],
      tools: tools.map((t, i) => ({ ...t, strict: true, ...(i === tools.length - 1 ? { cache_control: { type: "ephemeral" } } : {}) })),
      tool_choice: { type: "auto" },
      messages: messages as Anthropic.Beta.Messages.BetaMessageParam[],
      output_config: { effort: "medium" },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    } as unknown as Anthropic.Beta.Messages.MessageCreateParamsNonStreaming);
    const u = res.usage;
    return {
      content: res.content as unknown as ChatReply["content"],
      stopReason: res.stop_reason ?? "end_turn",
      model: res.model,
      usage: { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens ?? 0, cacheWrite: u.cache_creation_input_tokens ?? 0 },
    };
  }
}
