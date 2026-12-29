import { gmailForAccount } from "@/server/accounts";
import { requireCronSecret } from "@/server/cron";
import { handle, requireDb } from "@/server/http";
import { rankerFromEnv } from "@/server/ranking/ai";
import { notifier, pushSendFromEnv } from "@/server/notify";
import { embedderFromEnv } from "@/server/search/embed";
import { runTick } from "@/server/sync/jobs";
import { JOB_POOL } from "@/db";

export const maxDuration = 60;

/** Every minute: restore due snoozes, renew expiring watches, poll for new mail, rank what is unranked, index mail for search. */
export const GET = handle(async (request: Request) => {
  requireCronSecret(request);
  const db = requireDb(JOB_POOL);
  const result = await runTick(db, (a) => gmailForAccount(a, fetch, undefined, "background"), new Date(), rankerFromEnv(), {
    notify: notifier(db, await pushSendFromEnv()),
    embedder: embedderFromEnv(),
  });
  // A run where an account failed or had to wait answers 500, so Cloud Scheduler marks it failed
  // and a Google Cloud alert can email you (docs/DEPLOY.md). Accounts needing sign-in again are not failures.
  const status = result.accounts.failed > 0 || result.skipped > 0 ? 500 : 200;
  return Response.json(result, { status, headers: { "Cache-Control": "no-store" } });
});
