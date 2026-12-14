import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { Meter } from "../ranking/ai";
import { buildDraftMessage, DRAFT_PROMPT_VERSION, DRAFT_SYSTEM, type DraftPromptInput } from "../prompts/draft-v1";

export const DRAFT_MODEL = "claude-sonnet-5-5";

/** Returns the draft text, or null when the model declines. Throws on API errors. */
export type Drafter = {
  model: string;
  promptVersion: string;
  draft(input: DraftPromptInput, meter?: Meter): Promise<string | null>;
};

/** The Claude drafter, or null when ANTHROPIC_API_KEY is not set. */
export function drafterFromEnv(): Drafter | null {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 2, timeout: 45_000 });
  return {
    model: DRAFT_MODEL,
    promptVersion: DRAFT_PROMPT_VERSION,
    async draft(input, meter) {
      // No tools: the model can only return text; the user sends it (PRD: nothing sends without a tap).
      // Server-side fallback retries a mistaken safety decline on the recommended model.
      const res = await client.beta.messages.create({
        model: DRAFT_MODEL,
        max_tokens: 4096,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: DRAFT_SYSTEM,
        output_config: { effort: "low" },
        messages: [{ role: "user", content: buildDraftMessage(input) }],
      });
      await meter?.({ inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens });
      // A refusal, or a draft cut off at the token limit, is not something to put in front of the user.
      if (res.stop_reason !== "end_turn") return null;
      const text = res.content
        .filter((b) => b.type === "text")
        .map((b) => (b.type === "text" ? b.text : ""))
        .join("")
        .trim();
      return text || null;
    },
  };
}
