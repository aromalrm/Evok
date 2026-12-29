import { gmailForAccount } from "@/server/accounts";
import { senderAccount } from "@/server/compose";
import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { listMailbox, parseMailbox } from "@/server/mailbox";

/**
 * ?box=all|starred|important|sent|drafts|spam|trash &account=<id> (default: primary) &cursor=
 * One page of a Gmail folder, read live and not stored (D61). Returns { items, nextCursor }.
 */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const url = new URL(request.url);
  const box = parseMailbox(url.searchParams.get("box"));
  const db = requireDb();
  await rateLimit(db, session.userId, "mailbox");
  const account = await senderAccount(db, session.userId, url.searchParams.get("account"));
  // D81: one quick retry. A busy Gmail answers "try again shortly" in about a second, not ten.
  const page = await listMailbox(gmailForAccount(account, fetch, 1), box, url.searchParams.get("cursor"));
  return Response.json(page, { headers: { "Cache-Control": "no-store" } });
});
