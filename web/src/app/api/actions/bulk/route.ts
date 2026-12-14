import { applyBulkDone, parseBulkInput } from "@/server/actions";
import { gmailForAccount } from "@/server/accounts";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";

export const maxDuration = 60;

/**
 * Body: { batchId, threadIds }. Marks up to 100 threads done ("Clear all low priority").
 * Returns 502 if Gmail failed for any of them; retrying the same batch is safe.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "bulk");
  const result = await applyBulkDone(db, session.userId, parseBulkInput(body), (a) => gmailForAccount(a));
  return Response.json(result, { status: result.failed.length ? 502 : 200, headers: { "Cache-Control": "no-store" } });
});
