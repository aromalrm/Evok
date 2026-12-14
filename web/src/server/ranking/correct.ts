import "server-only";
import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, annotations, messages, threads } from "@/db/schema";
import { isUuid } from "../actions";
import { HttpError } from "../http";
import { newestMessageId } from "./rank";

/** Parses { score: 0..100 | null }; null clears the user's correction. */
export function parseScoreInput(body: unknown): number | null {
  const score = (body as { score?: unknown } | null)?.score;
  if (score === null) return null;
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 100) {
    throw new HttpError(400, "invalid_score");
  }
  return score;
}

/**
 * Stores the user's ranking correction on the thread's newest message (PRD F4). If the
 * message is not ranked yet, a placeholder keeps the override; ranking later fills it in.
 */
export async function setUserScore(db: Db, userId: string, threadId: string, score: number | null) {
  if (!isUuid(threadId)) throw new HttpError(404, "thread_not_found");
  const [row] = await db
    .select({ messageId: messages.id })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .innerJoin(messages, eq(messages.id, newestMessageId(threads.id)))
    .where(and(eq(threads.id, threadId), eq(accounts.userId, userId)))
    .limit(1);
  if (!row) throw new HttpError(404, "thread_not_found");

  await db
    .insert(annotations)
    .values({ messageId: row.messageId, category: "fyi", score: 50, model: "user", promptVersion: "user", userScoreOverride: score })
    .onConflictDoUpdate({ target: annotations.messageId, set: { userScoreOverride: score } });
  return { threadId, score };
}
