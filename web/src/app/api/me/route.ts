import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { getAccountForUser } from "@/server/accounts";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { vapidPublicKey } from "@/server/notify";

export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user) throw new HttpError(401, "unauthenticated");
  const account = await getAccountForUser(db, user.id);
  return Response.json(
    {
      user: { email: user.email, name: user.name, tonePreference: user.tonePreference, notifyThreshold: user.notifyThreshold },
      account: { backfillCompletedAt: account.backfillCompletedAt?.toISOString() ?? null },
      // Null when the server has no VAPID keys: the app then hides the notifications switch.
      push: { publicKey: vapidPublicKey() },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});

/**
 * Body (either field or both): { tonePreference: string | null } (up to 300 characters, used for
 * drafts); { notifyThreshold: 50..100 | null } (push for mail scoring at least this; null = off).
 */
export const PATCH = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== "object") throw new Error();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const set: { tonePreference?: string | null; notifyThreshold?: number | null } = {};
  if ("tonePreference" in body) {
    const tone = body.tonePreference;
    if (tone !== null && (typeof tone !== "string" || tone.length > 300)) throw new HttpError(400, "invalid_tone");
    set.tonePreference = typeof tone === "string" && tone.trim() ? tone.trim() : null;
  }
  if ("notifyThreshold" in body) {
    const t = body.notifyThreshold;
    if (t !== null && (typeof t !== "number" || !Number.isInteger(t) || t < 50 || t > 100)) throw new HttpError(400, "invalid_threshold");
    set.notifyThreshold = t;
  }
  if (Object.keys(set).length === 0) throw new HttpError(400, "invalid_body");
  const [user] = await requireDb()
    .update(users)
    .set(set)
    .where(eq(users.id, session.userId))
    .returning({ tonePreference: users.tonePreference, notifyThreshold: users.notifyThreshold });
  if (!user) throw new HttpError(401, "unauthenticated");
  return Response.json(user, { headers: { "Cache-Control": "no-store" } });
});
