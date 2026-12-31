import { gmailForAccount } from "@/server/accounts";
import { parseComposeInput, sendNewEmail } from "@/server/compose";
import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { readSendRequest } from "@/server/outgoing-files";

/**
 * Body: { to, cc?, subject, body, accountId? }: a new email, sent once, exactly as written (D61).
 * D108: or multipart/form-data with that JSON in "payload" and up to 10 files (4 MB in all) in "file".
 * Returns { sent: true, from }.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  await rateLimit(db, session.userId, "send");
  const { body, files } = await readSendRequest(request);
  const input = parseComposeInput(body);
  const result = await sendNewEmail(db, session.userId, input, (a) => gmailForAccount(a), files);
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
