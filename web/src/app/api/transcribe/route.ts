import { handle, HttpError, requireSession } from "@/server/http";
import { MAX_AUDIO_BYTES, transcribe } from "@/server/transcribe";

/** Body: raw audio (Content-Type audio/*, up to 4 MB). Returns { text }. Audio is not kept. */
export const POST = handle(async (request: Request) => {
  await requireSession(request);
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_AUDIO_BYTES) throw new HttpError(413, "audio_too_large");
  const audio = await request.arrayBuffer();
  const text = await transcribe(audio, request.headers.get("content-type") ?? "");
  return Response.json({ text }, { headers: { "Cache-Control": "no-store" } });
});
