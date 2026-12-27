import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { answererFromEnv } from "@/server/search/ai";
import { embedderFromEnv } from "@/server/search/embed";
import { eq } from "drizzle-orm";
import { accounts } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { parseSearchInput, searchInbox, type LiveBody } from "@/server/search/search";
import { parseThread } from "@/server/sync/parse";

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
  // Mail older than 30 days is read from Gmail for the answer (D75). The account row comes from
  // searchInbox's own results, which are already limited to this user's accounts.
  const liveBody: LiveBody = async (m) => {
    const [account] = await db.select().from(accounts).where(eq(accounts.id, m.accountId)).limit(1);
    if (!account || account.userId !== session.userId) return null;
    const parsed = parseThread(await gmailForAccount(account).getThread(m.gmailThreadId));
    const msg = parsed?.messages.find((x) => x.gmailMessageId === m.gmailMessageId);
    return msg ? { text: msg.bodyText, html: msg.bodyHtml } : null;
  };
  const result = await searchInbox(db, session.userId, question, { answerer: answererFromEnv(), embedder: embedderFromEnv(), liveBody });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
