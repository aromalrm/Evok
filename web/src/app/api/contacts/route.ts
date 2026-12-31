import { listContacts } from "@/server/contacts";
import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";

/**
 * GET: the user's recipient suggestions (D108), as { contacts: [{ email, name }] }, best first.
 * Read once when a compose sheet opens; the browser filters it as the user types.
 */
export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  await rateLimit(db, session.userId, "contacts");
  const contacts = await listContacts(db, session.userId);
  return Response.json({ contacts }, { headers: { "Cache-Control": "private, no-store" } });
});
