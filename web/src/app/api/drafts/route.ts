import { handle, HttpError, requireDb, requireSession } from "@/server/http";
import { drafterFromEnv } from "@/server/drafts/ai";
import { rateLimit } from "@/server/limits";
import { createDraft, createWrittenDraft, parseDraftInput, parseWrittenInput } from "@/server/drafts/drafts";

export const maxDuration = 60;

/**
 * Body: { threadId, points } for an AI draft, or { threadId, text } for the user's own words,
 * kept exactly (D67). Nothing is sent. Returns { id, text }, plus `taste` (true when the
 * learned style was used, D115) for an AI draft.
 */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "invalid_body");
  }
  const db = requireDb();
  await rateLimit(db, session.userId, "drafts");
  const written = typeof (body as { text?: unknown } | null)?.text === "string";
  const draft = written
    ? await createWrittenDraft(db, session.userId, parseWrittenInput(body))
    : await createDraft(db, session.userId, parseDraftInput(body), drafterFromEnv());
  return Response.json(draft, { headers: { "Cache-Control": "no-store" } });
});
