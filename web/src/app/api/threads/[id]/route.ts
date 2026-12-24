import type { NextRequest } from "next/server";
import { gmailForAccount } from "@/server/accounts";
import { handle, requireDb, requireSession } from "@/server/http";
import { getThreadDetail } from "@/server/threads";

export const GET = handle(async (request: NextRequest, ctx: RouteContext<"/api/threads/[id]">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  // D70: the complete email from Gmail (pictures, files, every part), saved copy as fallback.
  const thread = await getThreadDetail(requireDb(), session.userId, id, { gmailFor: gmailForAccount });
  return Response.json(thread, { headers: { "Cache-Control": "no-store" } });
});
