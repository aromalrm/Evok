import "server-only";
import type { Usage } from "../limits";
import { openaiKey, respond } from "../openai";
import { buildRankMessage, PROMPT_VERSION, RANK_SCHEMA, RANK_SYSTEM, type RankPromptInput } from "../prompts/rank-v1";

/** Ranking runs on every new email, so it uses OpenAI's fast, low-cost tier (PRD D55). */
export const RANK_MODEL = "gpt-6-luna";

export type RankOutput = {
  category: "action" | "reply" | "fyi" | "promo";
  score: number;
  summary: string;
  dueDate: string | null;
  needsReply: boolean;
  /** D86: things the email asks the user to do. Optional so older test rankers need not give it. */
  tasks?: RankTask[];
};

export type RankTask = { title: string; dueDate: string | null; priority: "high" | "normal" };

export const MAX_TASKS = 3;
const MAX_TASK_TITLE = 80;

/** A YYYY-MM-DD date we can read exactly, else null (never guessed). */
function exactDate(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v) ? v : null;
}

/** Keeps well-formed tasks only; a bad entry is dropped, never the whole ranking. */
function parseTasks(raw: unknown): RankTask[] {
  if (!Array.isArray(raw)) return [];
  const out: RankTask[] = [];
  for (const t of raw) {
    if (!t || typeof t !== "object") continue;
    const o = t as Record<string, unknown>;
    if (typeof o.title !== "string") continue;
    const title = o.title.replace(/\s+/g, " ").trim();
    if (!title) continue;
    out.push({
      title: title.length > MAX_TASK_TITLE ? `${title.slice(0, MAX_TASK_TITLE - 1).trimEnd()}…` : title,
      dueDate: exactDate(o.due_date),
      priority: o.priority === "high" ? "high" : "normal",
    });
    if (out.length === MAX_TASKS) break;
  }
  return out;
}

/** Receives the tokens a call used, before its result is returned. */
export type Meter = (usage: Usage) => Promise<void> | void;

/** Returns null when the model declines or its output is invalid; throws on API errors. */
export type Ranker = {
  model: string;
  promptVersion: string;
  rank(input: RankPromptInput, meter?: Meter): Promise<RankOutput | null>;
};

const CATEGORIES = new Set(["action", "reply", "fyi", "promo"]);

/** PRD ranking step 2: validate the model's JSON before storing anything. */
export function parseRankOutput(raw: unknown): RankOutput | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.category !== "string" || !CATEGORIES.has(o.category)) return null;
  if (typeof o.score !== "number" || !Number.isFinite(o.score)) return null;
  if (typeof o.summary !== "string") return null;
  if (typeof o.needs_reply !== "boolean") return null;
  let dueDate: string | null = null;
  if (typeof o.due_date === "string") {
    // A date we cannot read exactly is dropped, never guessed.
    const d = new Date(`${o.due_date}T00:00:00Z`);
    const exact = /^\d{4}-\d{2}-\d{2}$/.test(o.due_date) && !Number.isNaN(d.getTime()) && d.toISOString().startsWith(o.due_date);
    if (exact) dueDate = o.due_date;
  } else if (o.due_date !== null && o.due_date !== undefined) {
    return null;
  }
  const summary = o.summary.replace(/\s+/g, " ").trim();
  return {
    category: o.category as RankOutput["category"],
    score: Math.max(0, Math.min(100, Math.round(o.score))),
    summary: summary.length > 240 ? `${summary.slice(0, 239).trimEnd()}…` : summary,
    dueDate,
    needsReply: o.needs_reply,
    tasks: o.category === "promo" ? [] : parseTasks(o.tasks),
  };
}

/** The OpenAI ranker, or null when OPENAI_API_KEY is not set (threads then stay unranked). */
export function rankerFromEnv(f: typeof fetch = fetch): Ranker | null {
  const key = openaiKey();
  if (!key) return null;
  return {
    model: RANK_MODEL,
    promptVersion: PROMPT_VERSION,
    async rank(input, meter) {
      const { text, usage } = await respond(
        key,
        {
          model: RANK_MODEL,
          instructions: RANK_SYSTEM,
          input: buildRankMessage(input),
          schema: { name: "rank", schema: RANK_SCHEMA as unknown as Record<string, unknown> },
          effort: "low",
          maxOutputTokens: 2048,
          timeoutMs: 30_000,
        },
        f,
      );
      await meter?.(usage);
      if (!text) return null;
      try {
        return parseRankOutput(JSON.parse(text));
      } catch {
        return null;
      }
    },
  };
}
