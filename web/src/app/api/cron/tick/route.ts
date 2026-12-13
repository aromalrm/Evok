import { gmailForAccount } from "@/server/accounts";
import { requireCronSecret } from "@/server/cron";
import { handle, requireDb } from "@/server/http";
import { runTick } from "@/server/sync/jobs";

export const maxDuration = 60;

/** Every minute: restore due snoozes, renew expiring watches, poll for new mail. */
export const GET = handle(async (request: Request) => {
  requireCronSecret(request);
  const result = await runTick(requireDb(), (a) => gmailForAccount(a));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});
