import { deleteAccount, parseDeleteInput } from "@/server/account-deletion";
import { gmailForAccount } from "@/server/accounts";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { SESSION_COOKIE } from "@/server/session";

/**
 * Body: { confirm: "delete" }. Stops Gmail push, revokes Google access, erases every row the
 * user owns and clears the session. Returns { deleted, googleRevoked }.
 */
export const DELETE = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  parseDeleteInput(body);
  const db = requireDb();
  await rateLimit(db, session.userId, "account");
  const result = await deleteAccount(db, session.userId, (a) => gmailForAccount(a));
  return Response.json(result, {
    headers: {
      "Cache-Control": "no-store",
      "Set-Cookie": `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
    },
  });
});
