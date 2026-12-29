import { getOwnedAccount, gmailForAccount, listAccounts } from "@/server/accounts";
import { rankerFromEnv } from "@/server/ranking/ai";
import { rankHook } from "@/server/ranking/rank";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { backfillPage } from "@/server/sync/backfill";

// Each page also ranks its threads (up to 20 model calls, 5 at a time) during the first 25 s.
export const maxDuration = 60;
const RANK_WINDOW_MS = 25_000;

/**
 * Imports one page of the quick 7-day import (D56; days 8-30 follow in the background). Body: { cursor?: string, accountId?: string }.
 * Without accountId it takes the user's first account that still needs importing (M10: a user
 * can have several; a cursor alone continues that same account, as older clients send). The reply says which account it worked on and how many still wait.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let cursor: string | null = null;
  let accountId: string | null = null;
  try {
    const body = (await request.json()) as { cursor?: unknown; accountId?: unknown };
    if (body.cursor != null) {
      if (typeof body.cursor !== "string" || body.cursor.length > 512) throw new Error();
      cursor = body.cursor;
    }
    if (body.accountId != null) {
      if (typeof body.accountId !== "string" || body.accountId.length > 64) throw new Error();
      accountId = body.accountId;
    }
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "backfill");
  const all = await listAccounts(db, session.userId);
  if (all.length === 0) throw new HttpError(404, "account_not_found");
  const account = accountId ? await getOwnedAccount(db, session.userId, accountId) : all.find((a) => !a.backfillCompletedAt);
  if (!account) {
    return Response.json({ nextCursor: null, threadsSynced: 0, done: true, accountId: null, pendingAccounts: 0 }, { headers: { "Cache-Control": "no-store" } });
  }
  // Rank while the page has time to spare; threads left unranked are ranked by the every-minute tick,
  // so a slow AI call can never push the page past the function time limit.
  const rank = rankHook(db, account.id, account.email, rankerFromEnv());
  const started = Date.now();
  const onThread: typeof rank = async (t) => {
    if (Date.now() - started < RANK_WINDOW_MS) await rank(t);
  };
  const r = await backfillPage(db, account.id, gmailForAccount(account, fetch, undefined, "background"), cursor, { onThread });
  const result = { nextCursor: r.nextCursor, threadsSynced: r.threadsSynced, done: r.done };
  const pendingAccounts = all.filter((a) => a.id !== account.id && !a.backfillCompletedAt).length;
  return Response.json({ ...result, accountId: account.id, pendingAccounts }, { headers: { "Cache-Control": "no-store" } });
});
