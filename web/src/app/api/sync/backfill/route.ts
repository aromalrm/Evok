import { getAccountForUser, gmailForAccount } from "@/server/accounts";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { backfillPage } from "@/server/sync/backfill";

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
  const account = await getAccountForUser(db, session.userId);
  const result = await backfillPage(db, account.id, gmailForAccount(account), cursor);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
