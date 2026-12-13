import type { NextRequest } from "next/server";
import { handle, requireDb, requireSession } from "@/server/http";
import { getThreadDetail } from "@/server/threads";

export const GET = handle(async (request: NextRequest, ctx: RouteContext<"/api/threads/[id]">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  const thread = await getThreadDetail(requireDb(), session.userId, id);
  return Response.json(thread, { headers: { "Cache-Control": "no-store" } });
});
