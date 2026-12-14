import { gmailForAccount } from "@/server/accounts";
import { requireCronSecret } from "@/server/cron";
import { handle, requireDb } from "@/server/http";
import { rankerFromEnv } from "@/server/ranking/ai";
import { notifier, pushSendFromEnv } from "@/server/notify";
import { embedderFromEnv } from "@/server/search/embed";
import { runTick } from "@/server/sync/jobs";

export const maxDuration = 60;

/** Every minute: restore due snoozes, renew expiring watches, poll for new mail, rank what is unranked, index mail for search. */
export const GET = handle(async (request: Request) => {
  requireCronSecret(request);
  const db = requireDb();
  const result = await runTick(db, (a) => gmailForAccount(a), new Date(), rankerFromEnv(), {
    notify: notifier(db, await pushSendFromEnv()),
    embedder: embedderFromEnv(),
  });
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
