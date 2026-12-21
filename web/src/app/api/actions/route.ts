import { applyAction, parseActionInput } from "@/server/actions";
import { gmailForAccount } from "@/server/accounts";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";

/** Body: { clientActionId, threadId, type: "done" | "later" | "undo", snoozeUntil? } (later without snoozeUntil stays in Later, D59). Idempotent. */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const input = parseActionInput(body);
  const db = requireDb();
  await rateLimit(db, session.userId, "actions");
  const result = await applyAction(db, session.userId, input, (account) => gmailForAccount(account));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
