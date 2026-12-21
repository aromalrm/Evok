import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { avatarUrl, deleteAvatar, getAvatar, MAX_AVATAR_BYTES, putAvatar, sniffImage, storageConfig } from "@/server/avatar";
import { handle, HttpError, readCapped, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";

/** Profile photos (D60). Each user reaches only their own photo, by session. */

function requireStorage() {
  const cfg = storageConfig();
  if (!cfg) throw new HttpError(503, "photo_upload_off");
  return cfg;
}

/** The signed-in user's photo. The URL carries a version, so the browser may keep it. */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const cfg = requireStorage();
  const [user] = await requireDb().select({ at: users.avatarUpdatedAt }).from(users).where(eq(users.id, session.userId)).limit(1);
  if (!user?.at) throw new HttpError(404, "no_photo");
  const bytes = await getAvatar(cfg, session.userId);
  const type = bytes && sniffImage(bytes);
  if (!bytes || !type) throw new HttpError(404, "no_photo");
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": type,
      "Cache-Control": "private, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
    },
  });
});

/** Body: the image itself (JPEG, PNG or WebP, up to 200 KB). Returns { avatarUrl }. */
export const PUT = handle(async (request: Request) => {
  const session = await requireSession(request);
  const cfg = requireStorage();
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_AVATAR_BYTES) throw new HttpError(413, "image_too_large");
  const db = requireDb();
  await rateLimit(db, session.userId, "avatar");
  const bytes = await readCapped(request, MAX_AVATAR_BYTES, "image_too_large");
  const type = sniffImage(bytes); // trust the bytes, not the Content-Type header
  if (!type) throw new HttpError(415, "unsupported_image");
  await putAvatar(cfg, session.userId, bytes, type);
  const [user] = await db.update(users).set({ avatarUpdatedAt: new Date() }).where(eq(users.id, session.userId)).returning({ at: users.avatarUpdatedAt });
  if (!user) throw new HttpError(401, "unauthenticated");
  return Response.json({ avatarUrl: avatarUrl(user.at) }, { headers: { "Cache-Control": "no-store" } });
});

export const DELETE = handle(async (request: Request) => {
  const session = await requireSession(request);
  const cfg = requireStorage();
  const db = requireDb();
  await rateLimit(db, session.userId, "avatar");
  await deleteAvatar(cfg, session.userId);
  await db.update(users).set({ avatarUpdatedAt: null }).where(eq(users.id, session.userId));
  return Response.json({ avatarUrl: null }, { headers: { "Cache-Control": "no-store" } });
});
