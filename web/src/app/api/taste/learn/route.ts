import { handle, requireDb, requireSession } from "@/server/http";
import { rateLimit } from "@/server/limits";
import { learnerFromEnv, learnTaste } from "@/server/taste";

export const maxDuration = 60;

/** D113: reads the user's newest sent emails and learns how they write. Returns { enabled, lines, learnedAt }. */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  const db = requireDb();
  await rateLimit(db, session.userId, "taste_learn");
  return Response.json(await learnTaste(db, session.userId, learnerFromEnv()), { headers: { "Cache-Control": "no-store" } });
});
