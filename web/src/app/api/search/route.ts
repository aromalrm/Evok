import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { answererFromEnv } from "@/server/search/ai";
import { embedderFromEnv } from "@/server/search/embed";
import { parseSearchInput, searchInbox } from "@/server/search/search";

export const maxDuration = 60;

/**
 * Body: { question }. Answers from the user's own mail with sources:
 * { found, answer (with [S1] markers), sources: [{ ref, threadId, messageId, subject, from, sentAt }] }.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const { question } = parseSearchInput(body);
  const db = requireDb();
  await rateLimit(db, session.userId, "search");
  const result = await searchInbox(db, session.userId, question, { answerer: answererFromEnv(), embedder: embedderFromEnv() });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
