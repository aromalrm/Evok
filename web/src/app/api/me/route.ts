import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { listAccounts } from "@/server/accounts";
import { avatarUrl, storageConfig } from "@/server/avatar";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { vapidPublicKey } from "@/server/notify";
import { longLimited } from "@/server/sync/cooldown";

export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  const [user] = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user) throw new HttpError(401, "unauthenticated");
  const all = await listAccounts(db, user.id);
  if (all.length === 0) throw new HttpError(404, "account_not_found");
  // Ready once every connected account has its quick 7-day import (days 8-30 follow in the tick, D56).
  const pending = all.some((a) => !a.backfillCompletedAt);
  const limited = await longLimited(db, all);
  const latest = all.reduce((t, a) => Math.max(t, a.backfillCompletedAt?.getTime() ?? 0), 0);
  return Response.json(
    {
      user: { email: user.email, name: user.name, tonePreference: user.tonePreference, notifyThreshold: user.notifyThreshold, avatarUrl: avatarUrl(user.avatarUpdatedAt) },
      // False when the server has no storage key: the app then hides photo upload (D60).
      photoUpload: storageConfig() !== null,
      account: { backfillCompletedAt: pending ? null : new Date(latest).toISOString() },
      // gmailLimited (D84): Gmail has refused this inbox for half an hour or more; the app says so.
      accounts: all.map((a) => ({ id: a.id, email: a.email, backfillCompletedAt: a.backfillCompletedAt?.toISOString() ?? null, gmailLimited: limited.has(a.id) })),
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
