import { gmailForAccount } from "@/server/accounts";
import { senderAccount } from "@/server/compose";
import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { getMailboxThread, parseMailbox } from "@/server/mailbox";

/** ?id=<Gmail thread id>&box=<folder, default all>&account=<id>: the whole thread from Gmail, exactly as sent (D61). */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const url = new URL(request.url);
  const box = parseMailbox(url.searchParams.get("box") ?? "all");
  const db = requireDb();
  await rateLimit(db, session.userId, "mailbox");
  const account = await senderAccount(db, session.userId, url.searchParams.get("account"));
  const thread = await getMailboxThread(gmailForAccount(account), url.searchParams.get("id") ?? "", box);
  return Response.json(thread, { headers: { "Cache-Control": "no-store" } });
});
