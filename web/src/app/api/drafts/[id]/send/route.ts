import type { NextRequest } from "next/server";
import { gmailForAccount } from "@/server/accounts";
import { parseSendInput, sendDraft } from "@/server/drafts/drafts";
import { rateLimit } from "@/server/limits";
import { handle, requireDb, requireSession } from "@/server/http";
import { readSendRequest } from "@/server/outgoing-files";

/**
 * Body: { text } — the reply exactly as the user approved it. Sends once, in the same thread.
 * D108: or multipart/form-data with that JSON in "payload" and up to 10 files (4 MB in all) in "file".
 */
export const POST = handle(async (request: NextRequest, ctx: RouteContext<"/api/drafts/[id]/send">) => {
  const session = await requireSession(request);
  const { id } = await ctx.params;
  const db = requireDb();
  await rateLimit(db, session.userId, "send");
  const { body, files } = await readSendRequest(request);
  const result = await sendDraft(db, session.userId, id, { ...parseSendInput(body), files }, (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
