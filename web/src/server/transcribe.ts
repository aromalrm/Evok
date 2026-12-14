import "server-only";
import { ConfigError } from "./env";
import { fetchWithBackoff } from "./google/fetch";
import { HttpError } from "./http";

// Vercel rejects request bodies over 4.5 MB; compressed speech is far smaller.
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const AUDIO_TYPE = /^audio\/[a-z0-9.+-]+(;.*)?$/i;

/**
 * PRD drafting step 1: speech to text with Deepgram. The audio is forwarded and never
 * stored or logged. `mip_opt_out` keeps it out of Deepgram's model improvement programme.
 */
export async function transcribe(
  audio: ArrayBuffer,
  contentType: string,
  f: typeof fetch = fetch,
): Promise<{ text: string; seconds: number }> {
  const key = process.env.DEEPGRAM_API_KEY;
  if (!key) throw new ConfigError("DEEPGRAM_API_KEY is not set");
  if (!AUDIO_TYPE.test(contentType)) throw new HttpError(415, "unsupported_audio_type");
  if (audio.byteLength === 0) throw new HttpError(400, "empty_audio");
  if (audio.byteLength > MAX_AUDIO_BYTES) throw new HttpError(413, "audio_too_large");

  const url = "https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&mip_opt_out=true";
  const res = await fetchWithBackoff(
    url,
    { method: "POST", headers: { Authorization: `Token ${key}`, "Content-Type": contentType.split(";")[0] }, body: audio },
    { fetch: f, retries: 2 },
  );
  if (!res.ok) {
    console.error("transcription failed", res.status);
    throw new HttpError(502, "transcription_failed");
  }
  const body = (await res.json()) as {
    metadata?: { duration?: number };
    results?: { channels?: { alternatives?: { transcript?: string }[] }[] };
  };
  const seconds = Number(body.metadata?.duration);
  return {
    text: body.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? "",
    // Billed by audio length; when Deepgram omits it, estimate from size (about 6 KB/s for Opus speech).
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : audio.byteLength / 6_000,
  };
}
