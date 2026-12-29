import { gmailForAccount } from "@/server/accounts";
import { verifyPubSubToken, parsePush } from "@/server/google/pubsub";
import { handle, HttpError, requireDb } from "@/server/http";
import { rankerFromEnv } from "@/server/ranking/ai";
import { notifier, pushSendFromEnv } from "@/server/notify";
import { handlePush } from "@/server/sync/jobs";
import { inBackground } from "@/server/background";

export const maxDuration = 60;

/**
 * Pub/Sub push endpoint for Gmail notifications. Only Google-signed requests from our
 * subscription's service account are accepted. Always acks valid requests (204): failures are
 * picked up by the every-minute poll, so Pub/Sub never needs to retry. The sync itself runs after
 * the response (see inBackground).
 */
export const POST = handle(async (request: Request) => {
  if (!(await verifyPubSubToken(request.headers.get("authorization")))) throw new HttpError(401, "unauthorized");
  const push = parsePush(await request.json().catch(() => null));
  if (!push) return new Response(null, { status: 204 });
  // Answer Pub/Sub at once and sync after the response: a slow Gmail or AI call must not make
  // Pub/Sub time out and resend the event. If the background work fails, the poll catches up.
  await inBackground("push sync failed", async () => {
    const db = requireDb();
    await handlePush(db, push.emailAddress, (a) => gmailForAccount(a, fetch, undefined, "background"), rankerFromEnv(), notifier(db, await pushSendFromEnv()));
  });
  return new Response(null, { status: 204 });
});
