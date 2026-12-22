import { gmailForAccount } from "@/server/accounts";
import { parseComposeInput, sendNewEmail } from "@/server/compose";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";

/**
 * Body: { to, cc?, subject, body, accountId? }: a new email, sent once, exactly as written (D61).
 * Returns { sent: true, from }.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const input = parseComposeInput(body);
  const db = requireDb();
  await rateLimit(db, session.userId, "send");
  const result = await sendNewEmail(db, session.userId, input, (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
