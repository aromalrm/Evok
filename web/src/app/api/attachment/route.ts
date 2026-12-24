import { gmailForAccount } from "@/server/accounts";
import { disposition, GMAIL_ID, PART_ID, readAttachment, servedType } from "@/server/attachments";
import { senderAccount } from "@/server/compose";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { isUuid } from "@/server/actions";
import { GoogleApiError } from "@/server/google/fetch";
import { LOGO_CSP } from "@/lib/security-headers";

/**
 * D70: GET /api/attachment?account=<id>&message=<Gmail message id>&part=<part> — a picture or
 * file from one of the user's own emails, read from Gmail with their account. Pictures open in
 * place; any other file (PDFs too) is downloaded, so nothing in it can run on Evok.
 */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const params = new URL(request.url).searchParams;
  const accountId = params.get("account") ?? "";
  const message = params.get("message") ?? "";
  const part = params.get("part") ?? "";
  if (!isUuid(accountId) || !GMAIL_ID.test(message) || !PART_ID.test(part)) throw new HttpError(400, "invalid_attachment");
  const db = requireDb();
  await rateLimit(db, session.userId, "attachment");
  // Only the user's own accounts: another account's id is "not found".
  const account = await senderAccount(db, session.userId, accountId);
  const file = await readAttachment(gmailForAccount(account), message, part).catch((e: unknown) => {
    if (e instanceof GoogleApiError && (e.status === 404 || e.status === 400)) return null;
    throw e;
  });
  if (!file) throw new HttpError(404, "attachment_not_found");
  const served = servedType(file.type);
  return new Response(file.body as BodyInit, {
    headers: {
      "Content-Type": served.type,
      "Content-Disposition": disposition(served.inline, file.name),
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      // next.config sets the same policy for this path: a file opened here can't run script.
      "Content-Security-Policy": LOGO_CSP,
    },
  });
});
