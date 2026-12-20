import { gmailForAccount, listAccounts } from "@/server/accounts";
import { rankHook } from "@/server/ranking/rank";
import { rateLimit } from "@/server/limits";
import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { firstScreen } from "@/server/sync/backfill";

// Headers only and no AI, so this answers in a few seconds.
export const maxDuration = 30;

/**
 * The first step after sign-in (PRD D57): the newest inbox threads, headers and previews only,
 * for the user's first account that still needs importing. The app shows the inbox when this
 * answers, then runs `POST /api/sync/backfill` in the background for bodies and AI ranks.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  await rateLimit(db, session.userId, "backfill");
  const all = await listAccounts(db, session.userId);
  if (all.length === 0) throw new HttpError(404, "account_not_found");
  const account = all.find((a) => !a.backfillCompletedAt);
  if (!account) return Response.json({ threadsSynced: 0 }, { headers: { "Cache-Control": "no-store" } });
  // Rules only: ranker null never calls the AI; mail the rules cannot place stays unranked for now.
  const onThread = rankHook(db, account.id, account.email, null);
  const result = await firstScreen(db, account.id, gmailForAccount(account), { onThread });
  return Response.json({ threadsSynced: result.threadsSynced }, { headers: { "Cache-Control": "no-store" } });
});
