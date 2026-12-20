import "server-only";
import { openaiKey, respond } from "../openai";
import type { Meter } from "../ranking/ai";
import { buildSearchMessage, SEARCH_PROMPT_VERSION, SEARCH_SCHEMA, SEARCH_SYSTEM, type SearchSource } from "../prompts/search-v1";

export const SEARCH_MODEL = "gpt-6.2-sol";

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

/** The OpenAI answerer, or null when OPENAI_API_KEY is not set. */
export function answererFromEnv(f: typeof fetch = fetch): Answerer | null {
  const key = openaiKey();
  if (!key) return null;
  return {
    model: SEARCH_MODEL,
    promptVersion: SEARCH_PROMPT_VERSION,
    async answer(question, sources, meter) {
      // No tools: the model can only return an answer about the emails it is shown.
      const { text, usage } = await respond(
        key,
        {
          model: SEARCH_MODEL,
          instructions: SEARCH_SYSTEM,
          input: buildSearchMessage(question, new Date().toISOString().slice(0, 10), sources),
          schema: { name: "answer", schema: SEARCH_SCHEMA as unknown as Record<string, unknown> },
          effort: "low",
          maxOutputTokens: 4096,
          timeoutMs: 45_000,
        },
        f,
      );
      await meter?.(usage);
      if (!text) return null;
      try {
        return parseAnswer(JSON.parse(text));
      } catch {
        return null;
      }
    },
  };
}
