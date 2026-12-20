import "server-only";
import { openaiKey, respond } from "../openai";
import type { Meter } from "../ranking/ai";
import { buildDraftMessage, DRAFT_PROMPT_VERSION, DRAFT_SYSTEM, type DraftPromptInput } from "../prompts/draft-v1";

/** Drafts are few and read by the user, so they use a stronger tier than ranking (PRD D55). */
export const DRAFT_MODEL = "gpt-6.2-sol";

/** Returns the draft text, or null when the model declines. Throws on API errors. */
export type Drafter = {
  model: string;
  promptVersion: string;
  draft(input: DraftPromptInput, meter?: Meter): Promise<string | null>;
};

/** The OpenAI drafter, or null when OPENAI_API_KEY is not set. */
export function drafterFromEnv(f: typeof fetch = fetch): Drafter | null {
  const key = openaiKey();
  if (!key) return null;
  return {
    model: DRAFT_MODEL,
    promptVersion: DRAFT_PROMPT_VERSION,
    async draft(input, meter) {
      // No tools: the model can only return text; the user sends it (PRD: nothing sends without a tap).
      // A refusal, or a draft cut off at the token limit, comes back as null and is never shown.
      const { text, usage } = await respond(
        key,
        { model: DRAFT_MODEL, instructions: DRAFT_SYSTEM, input: buildDraftMessage(input), effort: "low", maxOutputTokens: 4096, timeoutMs: 45_000 },
        f,
      );
      await meter?.(usage);
      return text;
    },
  };
}
