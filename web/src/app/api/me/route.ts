import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { getAccountForUser } from "@/server/accounts";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";

export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user) throw new HttpError(401, "unauthenticated");
  const account = await getAccountForUser(db, user.id);
  return Response.json(
    {
      user: { email: user.email, name: user.name },
      account: { backfillCompletedAt: account.backfillCompletedAt?.toISOString() ?? null },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
