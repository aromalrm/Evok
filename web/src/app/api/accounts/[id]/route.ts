import { disconnectAccount } from "@/server/account-deletion";
import { gmailForAccount } from "@/server/accounts";
import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";

/**
 * Disconnects one Gmail account (M10): stops push, revokes its Google access and deletes its
 * mail from Evok. 409 last_account for the only account (use DELETE /api/account instead).
 */
export const DELETE = handle(async (request: Request, ctx: RouteContext<"/api/accounts/[id]">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  const db = requireDb();
  await rateLimit(db, session.userId, "account");
  const result = await disconnectAccount(db, session.userId, id, (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
