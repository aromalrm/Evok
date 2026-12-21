import { handle, HttpError, requireDb, requireSession } from "@/server/http";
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
  const audio = await readCapped(request, MAX_AUDIO_BYTES);
  const { text, seconds } = await transcribe(audio, request.headers.get("content-type") ?? "");
  await recordUsage(db, session.userId, "transcribe", { audioSeconds: seconds });
  return Response.json({ text }, { headers: { "Cache-Control": "no-store" } });
});

/**
 * Reads the body but stops at `max` bytes. Content-Length alone is not enough: a chunked upload
 * has none, and would otherwise be read whole into memory before its size is checked.
 */
async function readCapped(request: Request, max: number): Promise<ArrayBuffer> {
  if (!request.body) return new ArrayBuffer(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new HttpError(413, "audio_too_large");
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out.buffer;
}
