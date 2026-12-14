import { and, eq } from "drizzle-orm";
import { pushSubscriptions } from "@/db/schema";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { parseSubscription, saveSubscription } from "@/server/notify";

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
}

/** Body: a browser PushSubscription ({ endpoint, keys: { p256dh, auth } }). Saves this browser. */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  const sub = parseSubscription(await readJson(request));
  const db = requireDb();
  await rateLimit(db, session.userId, "push");
  await saveSubscription(db, session.userId, sub);
  return Response.json({ saved: true }, { headers: { "Cache-Control": "no-store" } });
});

/** Body: { endpoint }. Forgets this browser (notifications off, or signing out). */
export const DELETE = handle(async (request: Request) => {
  const session = await requireSession(request);
  const endpoint = (await readJson(request) as { endpoint?: unknown } | null)?.endpoint;
  if (typeof endpoint !== "string" || endpoint.length > 1000) throw new HttpError(400, "invalid_subscription");
  const db = requireDb();
  await rateLimit(db, session.userId, "push");
  const removed = await db
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.userId, session.userId), eq(pushSubscriptions.endpoint, endpoint)))
    .returning({ id: pushSubscriptions.id });
  return Response.json({ removed: removed.length }, { headers: { "Cache-Control": "no-store" } });
});
