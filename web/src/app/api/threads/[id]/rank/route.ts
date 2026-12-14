import type { NextRequest } from "next/server";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { parseScoreInput, setUserScore } from "@/server/ranking/correct";

/** Body: { score: 0..100 | null }. Corrects (or clears the correction of) a thread's rank. */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/threads/[id]/rank">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const result = await setUserScore(requireDb(), session.userId, id, parseScoreInput(body));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
