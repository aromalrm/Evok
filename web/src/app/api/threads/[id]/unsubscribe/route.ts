import type { NextRequest } from "next/server";
import { gmailForAccount } from "@/server/accounts";
import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { unsubscribe, unsubscribeMethod } from "@/server/unsubscribe";

/** M9: { method: "one_click" | "mailto" | "link" | null, url? (link only) } for the thread's newest received email. */
export const GET = handle(async (request: NextRequest, ctx: RouteContext<"/api/threads/[id]/unsubscribe">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  const db = requireDb();
  await rateLimit(db, session.userId, "unsubscribe");
  const result = await unsubscribeMethod(db, session.userId, id, (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});

/**
 * M9: unsubscribes from the sender. Returns { method, done } or, for a plain link, { method:
 * "link", done: false, url } for the app to open. 422 no_unsubscribe when the email has none.
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/threads/[id]/unsubscribe">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  const db = requireDb();
  await rateLimit(db, session.userId, "unsubscribe");
  const result = await unsubscribe(db, session.userId, id, (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
