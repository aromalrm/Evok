import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { getTaste, parseTastePatch, resetTaste, updateTaste } from "@/server/taste";

/**
 * D113 Taste. GET: { enabled, lines, learnedAt }. PATCH: { lines?, enabled? } saves the user's
 * edits or switches Taste on or off. DELETE: forgets the learned profile.
 */
const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  await rateLimit(db, session.userId, "taste");
  return Response.json(await getTaste(db, session.userId), noStore);
});

export const PATCH = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const patch = parseTastePatch(body);
  const db = requireDb();
  await rateLimit(db, session.userId, "taste");
  return Response.json(await updateTaste(db, session.userId, patch), noStore);
});

export const DELETE = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  await rateLimit(db, session.userId, "taste");
  return Response.json(await resetTaste(db, session.userId), noStore);
});
