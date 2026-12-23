import "server-only";
import { ConfigError } from "./env";
import { fetchWithBackoff } from "./google/fetch";
import { HttpError } from "./http";
import { OPENAI_BASE, openaiKey } from "./openai";

// Vercel rejects request bodies over 4.5 MB; compressed speech is far smaller.
export const MAX_AUDIO_BYTES = 4 * 1024 * 1024;
const AUDIO_TYPE = /^audio\/[a-z0-9.+-]+(;.*)?$/i;
export const TRANSCRIBE_MODEL = "gpt-transcribe";

/** File names OpenAI recognises for the formats browsers record in. */
function fileName(type: string): string {
  const sub = type.split("/")[1] ?? "webm";
  const ext = { mpeg: "mp3", "x-m4a": "m4a", mp4: "m4a", aac: "m4a", "x-wav": "wav" }[sub] ?? sub;
  return `speech.${ext.replace(/[^a-z0-9]/g, "") || "webm"}`;
}

/**
 * PRD drafting step 1: speech to text with OpenAI (D55). The audio is forwarded and never
 * stored or logged. OpenAI does not train on API data.
 */
export async function transcribe(
  audio: ArrayBuffer,
  contentType: string,
  f: typeof fetch = fetch,
): Promise<{ text: string; seconds: number }> {
  const key = openaiKey();
  if (!key) throw new ConfigError("OPENAI_API_KEY is not set");
  if (!AUDIO_TYPE.test(contentType)) throw new HttpError(415, "unsupported_audio_type");
  if (audio.byteLength === 0) throw new HttpError(400, "empty_audio");
  if (audio.byteLength > MAX_AUDIO_BYTES) throw new HttpError(413, "audio_too_large");

  const type = contentType.split(";")[0].trim().toLowerCase();
  const form = new FormData();
  form.append("file", new Blob([audio], { type }), fileName(type));
  form.append("model", TRANSCRIBE_MODEL);
  form.append("response_format", "json");
  // Dictation (D67): the speaker's own words as clean written text, without filler words.
  form.append("prompt", "Write down exactly what the speaker says, with normal punctuation. Leave out filler words such as um, uh and er.");

  const res = await fetchWithBackoff(
    `${OPENAI_BASE}/audio/transcriptions`,
    { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: form, signal: AbortSignal.timeout(45_000) },
    { fetch: f, retries: 2 },
  );
  if (!res.ok) {
    console.error("transcription failed", res.status);
    throw new HttpError(502, "transcription_failed");
  }
  const body = (await res.json()) as { text?: string; usage?: { type?: string; seconds?: number } };
  const seconds = body.usage?.type === "duration" ? Number(body.usage.seconds) : NaN;
  return {
    text: body.text?.trim() ?? "",
    // The daily audio limit counts seconds; when OpenAI reports tokens instead, estimate from size
    // (about 6 KB/s for Opus speech).
    seconds: Number.isFinite(seconds) && seconds > 0 ? seconds : audio.byteLength / 6_000,
  };
}
