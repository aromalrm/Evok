import { handle, HttpError, readCapped, requireDb, requireSession } from "@/server/http";
import { rateLimit, recordUsage, requireAiBudget } from "@/server/limits";
import { MAX_AUDIO_BYTES, transcribe } from "@/server/transcribe";

/** Body: raw audio (Content-Type audio/*, up to 4 MB). Returns { text }. Audio is not kept. */
export const POST = handle(async (request: Request) => {
  const session = await requireSession(request);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_AUDIO_BYTES) throw new HttpError(413, "audio_too_large");
  const db = requireDb();
  await rateLimit(db, session.userId, "transcribe");
  await requireAiBudget(db, session.userId, "transcribe");
  const audio = (await readCapped(request, MAX_AUDIO_BYTES, "audio_too_large")).buffer as ArrayBuffer;
  const { text, seconds } = await transcribe(audio, request.headers.get("content-type") ?? "");
  await recordUsage(db, session.userId, "transcribe", { audioSeconds: seconds });
  return Response.json({ text }, { headers: { "Cache-Control": "no-store" } });
});
