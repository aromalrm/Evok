import { gmailForAccount } from "@/server/accounts";
import { requireCronSecret } from "@/server/cron";
import { handle, requireDb } from "@/server/http";
import { enforceRetention } from "@/server/retention";
import { cooldowns, waiting } from "@/server/sync/cooldown";
import { pubsubTopic, renewWatches } from "@/server/sync/watch";

export const maxDuration = 60;

/**
 * Daily: the storage clean-up (D75: short copies after 30 days, search entries after 90), then
 * renew every Gmail watch (Gmail requires renewal at least every 7 days).
 */
export const GET = handle(async (request: Request) => {
  requireCronSecret(request);
  const db = requireDb();
  const retention = await enforceRetention(db, new Date(), 20_000);
  const topic = pubsubTopic();
  if (!topic) return Response.json({ retention, skipped: "GMAIL_PUBSUB_TOPIC not set" }, { headers: { "Cache-Control": "no-store" } });
  // D83: an account Gmail is rate-limiting is renewed by the minute job once its wait is over.
  const resting = waiting(await cooldowns(db), new Date());
  const result = await renewWatches(db, (a) => gmailForAccount(a, fetch, undefined, "background"), topic, new Date(Date.now() + 8 * 86_400_000), resting);
  return Response.json({ retention, ...result }, { headers: { "Cache-Control": "no-store" } });
});
