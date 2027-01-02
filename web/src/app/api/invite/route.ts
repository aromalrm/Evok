import { accessTokenFor, getOwnedAccount } from "@/server/accounts";
import { answerInvite, inviteStatus } from "@/server/calendar";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";

/**
 * D120 calendar invites. GET ?accountId=&uid=[&recurrenceId=]: where the person stands on the invite
 * ({ state: "answered", answer } | "open" | "needs_permission" | "not_in_calendar" | "not_invited" }).
 * POST { accountId, uid, recurrenceId?, answer: "accepted" | "tentative" | "declined" }: answers it in their Google
 * Calendar and tells the organizer; "needs_permission" when Evok may not use the calendar yet.
 */
const noStore = { headers: { "Cache-Control": "no-store" } };

export const GET = handle(async (request: Request) => {
  const session = await requireSession(request);
  const url = new URL(request.url);
  const db = requireDb();
  await rateLimit(db, session.userId, "invite");
  const account = await getOwnedAccount(db, session.userId, url.searchParams.get("accountId") ?? "");
  return Response.json(await inviteStatus(account, url.searchParams.get("uid"), accessTokenFor, fetch, url.searchParams.get("recurrenceId")), noStore);
});

export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: { accountId?: unknown; uid?: unknown; recurrenceId?: unknown; answer?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "invite");
  const account = await getOwnedAccount(db, session.userId, typeof body?.accountId === "string" ? body.accountId : "");
  return Response.json(await answerInvite(account, body.uid, body.answer, accessTokenFor, fetch, body.recurrenceId), noStore);
});
