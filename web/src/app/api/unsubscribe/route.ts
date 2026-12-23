import { gmailForAccount } from "@/server/accounts";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { MAX_UNSUBSCRIBE_CHECKS, unsubscribeMethods } from "@/server/unsubscribe";

/**
 * D68: body { threadIds: string[] } (up to 30). Returns { results: { [threadId]: { method, url? } } },
 * the same answer GET /api/threads/:id/unsubscribe gives for one thread. Nothing is changed.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const ids = (body as { threadIds?: unknown } | null)?.threadIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_UNSUBSCRIBE_CHECKS || !ids.every((i) => typeof i === "string" && i.length <= 64)) {
    throw new HttpError(400, "invalid_thread_ids");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "unsubscribe");
  const results = await unsubscribeMethods(db, session.userId, ids as string[], (a) => gmailForAccount(a));
  return Response.json({ results }, { headers: { "Cache-Control": "no-store" } });
});
