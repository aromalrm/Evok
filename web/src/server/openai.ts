import "server-only";
import { fetchWithBackoff } from "./google/fetch";
import type { Usage } from "./limits";

/** OpenAI powers ranking, drafts, search answers, transcription and embeddings (PRD D55). */
export const OPENAI_BASE = "https://api.openai.com/v1";

export function openaiKey(): string | null {
  return process.env.OPENAI_API_KEY?.trim() || null;
}

export type Effort = "none" | "minimal" | "low" | "medium" | "high";

export type RespondInput = {
  model: string;
  instructions: string;
  input: string;
  /** Strict JSON output (OpenAI Structured Outputs). Omit for plain text. */
  schema?: { name: string; schema: Record<string, unknown> };
  effort?: Effort;
  maxOutputTokens: number;
  timeoutMs: number;
};

type ResponseBody = {
  status?: string;
  output?: { type?: string; content?: { type?: string; text?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
};

/**
 * One call to the Responses API. Returns the model's text, or null when the response is not
 * complete (cut off at the token limit, filtered) or the model refused. Throws on HTTP errors.
 * No tools are ever passed: the model can only return text (PRD security rules). `store: false`
 * keeps OpenAI from saving the response for later retrieval.
 */
export async function respond(
  key: string,
  req: RespondInput,
  f: typeof fetch = fetch,
): Promise<{ text: string | null; usage: Usage }> {
  const body: Record<string, unknown> = {
    model: req.model,
    instructions: req.instructions,
    input: req.input,
    max_output_tokens: req.maxOutputTokens,
    store: false,
  };
  if (req.effort) body.reasoning = { effort: req.effort };
  if (req.schema) body.text = { format: { type: "json_schema", name: req.schema.name, schema: req.schema.schema, strict: true } };

  const res = await fetchWithBackoff(
    `${OPENAI_BASE}/responses`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(req.timeoutMs),
    },
    { fetch: f, retries: 2 },
  );
  if (!res.ok) {
    console.error("openai request failed", res.status);
    throw new Error(`openai request failed: ${res.status}`);
  }
  const data = (await res.json()) as ResponseBody;
  const usage = { inputTokens: data.usage?.input_tokens ?? 0, outputTokens: data.usage?.output_tokens ?? 0 };
  if (data.status !== "completed") return { text: null, usage };
  const parts = (data.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
  if (parts.some((p) => p.type === "refusal")) return { text: null, usage };
  const text = parts
    .filter((p) => p.type === "output_text")
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  return { text: text || null, usage };
}
