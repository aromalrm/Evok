import type { NextRequest } from "next/server";
import { gmailForAccount } from "@/server/accounts";
import { parseSendInput, sendDraft } from "@/server/drafts/drafts";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";

/** Body: { text } — the reply exactly as the user approved it. Sends once, in the same thread. */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/drafts/[id]/send">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "send");
  const result = await sendDraft(db, session.userId, id, parseSendInput(body), (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
