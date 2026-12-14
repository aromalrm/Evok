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
      user: { email: user.email, name: user.name, tonePreference: user.tonePreference },
      account: { backfillCompletedAt: account.backfillCompletedAt?.toISOString() ?? null },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

/** Body: { tonePreference: string | null } (up to 300 characters), used when drafting replies. */
export const PATCH = handle(async (request: Request) => {
  const session = await requireSession(request);
  let tone: unknown;
  try {
    tone = ((await request.json()) as { tonePreference?: unknown }).tonePreference;
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  if (tone !== null && (typeof tone !== "string" || tone.length > 300)) throw new HttpError(400, "invalid_tone");
  const value = typeof tone === "string" && tone.trim() ? tone.trim() : null;
  await requireDb().update(users).set({ tonePreference: value }).where(eq(users.id, session.userId));
  return Response.json({ tonePreference: value }, { headers: { "Cache-Control": "no-store" } });
});
