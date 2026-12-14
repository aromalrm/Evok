import { getAccountForUser, getUserEmail, gmailForAccount } from "@/server/accounts";
import { rankerFromEnv } from "@/server/ranking/ai";
import { rankHook } from "@/server/ranking/rank";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { backfillPage } from "@/server/sync/backfill";

// Each page also ranks its threads (up to 20 model calls, 5 at a time).
export const maxDuration = 60;

/** Imports one page of the 30-day backfill. Body: { cursor?: string }. */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let cursor: string | null = null;
  try {
    const body = (await request.json()) as { cursor?: unknown };
    if (body.cursor != null) {
      if (typeof body.cursor !== "string" || body.cursor.length > 512) throw new Error();
      cursor = body.cursor;
    }
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "backfill");
  const account = await getAccountForUser(db, session.userId);
  const onThread = rankHook(db, account.id, await getUserEmail(db, session.userId), rankerFromEnv());
  const result = await backfillPage(db, account.id, gmailForAccount(account), cursor, { onThread });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
