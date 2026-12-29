import type { NextRequest } from "next/server";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { parseDoneBody, setTaskDone } from "@/server/tasks";

/** D86: body { done: boolean } ticks or unticks one task. The email is left as it is. */
export const PATCH = handle(async (request: NextRequest, ctx: RouteContext<"/api/tasks/[id]">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const done = parseDoneBody(body);
  const db = requireDb();
  await rateLimit(db, session.userId, "actions");
  return Response.json(await setTaskDone(db, session.userId, id, done), { headers: { "Cache-Control": "no-store" } });
});
