import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Meter } from "../ranking/ai";
import { buildSearchMessage, SEARCH_PROMPT_VERSION, SEARCH_SCHEMA, SEARCH_SYSTEM, type SearchSource } from "../prompts/search-v1";

export const SEARCH_MODEL = "claude-sonnet-5-5";

export type Answer = { found: boolean; answer: string };

/** Returns null when the model declines or its output is invalid. Throws on API errors. */
export type Answerer = {
  model: string;
  promptVersion: string;
  answer(question: string, sources: SearchSource[], meter?: Meter): Promise<Answer | null>;
};

export function parseAnswer(raw: unknown): Answer | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.found !== "boolean" || typeof o.answer !== "string") return null;
  return { found: o.found, answer: o.answer.trim() };
}

/** The Claude answerer, or null when ANTHROPIC_API_KEY is not set. */
export function answererFromEnv(): Answerer | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 2, timeout: 45_000 });
  return {
    model: SEARCH_MODEL,
    promptVersion: SEARCH_PROMPT_VERSION,
    async answer(question, sources, meter) {
      // No tools: the model can only return an answer about the emails it is shown.
      const res = await client.beta.messages.create({
        model: SEARCH_MODEL,
        max_tokens: 4096,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: SEARCH_SYSTEM,
        output_config: { effort: "low", format: { type: "json_schema", schema: SEARCH_SCHEMA } },
        messages: [{ role: "user", content: buildSearchMessage(question, new Date().toISOString().slice(0, 10), sources) }],
      });
      await meter?.({ inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens });
      if (res.stop_reason !== "end_turn") return null;
      const text = res.content.find((b) => b.type === "text");
      if (!text || text.type !== "text") return null;
      try {
        return parseAnswer(JSON.parse(text.text));
      } catch {
        return null;
      }
    },
  };
}
