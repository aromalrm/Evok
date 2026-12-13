import { gmailForAccount } from "@/server/accounts";
import { requireCronSecret } from "@/server/cron";
import { handle, requireDb } from "@/server/http";
import { pubsubTopic, renewWatches } from "@/server/sync/watch";

export const maxDuration = 60;

/** Daily: renew every Gmail watch (Gmail requires renewal at least every 7 days). */
export const GET = handle(async (request: Request) => {
  requireCronSecret(request);
  const topic = pubsubTopic();
  if (!topic) return Response.json({ skipped: "GMAIL_PUBSUB_TOPIC not set" });
  const result = await renewWatches(requireDb(), (a) => gmailForAccount(a), topic, new Date(Date.now() + 8 * 86_400_000));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
