import "server-only";
import { fetchWithBackoff } from "../google/fetch";

export const EMBED_MODEL = "voyage-4";
export const EMBED_DIMENSIONS = 1024;
const URL = "https://api.voyageai.com/v1/embeddings";
/** Voyage accepts up to 1,000 texts per request. Our batches stay well under its token limit. */
export const MAX_BATCH = 128;

export type Embedder = {
  model: string;
  /** One vector per text, in order, plus the tokens used. Throws on API errors. */
  embed(texts: string[], inputType: "document" | "query"): Promise<{ vectors: number[][]; tokens: number }>;
};

/** The Voyage embedder, or null when VOYAGE_API_KEY is not set (search then uses words only). */
export function embedderFromEnv(f: typeof fetch = fetch): Embedder | null {
  const key = process.env.VOYAGE_API_KEY;
  if (!key) return null;
  return {
    model: EMBED_MODEL,
    async embed(texts, inputType) {
      const vectors: number[][] = [];
      let tokens = 0;
      for (let i = 0; i < texts.length; i += MAX_BATCH) {
        const batch = texts.slice(i, i + MAX_BATCH);
        const res = await fetchWithBackoff(
          URL,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
            body: JSON.stringify({ input: batch, model: EMBED_MODEL, input_type: inputType, output_dimension: EMBED_DIMENSIONS, truncation: true }),
          },
          { fetch: f, retries: 2 },
        );
        if (!res.ok) {
          console.error("embedding failed", res.status);
          throw new Error(`embedding failed: ${res.status}`);
        }
        const body = (await res.json()) as { data?: { embedding?: number[]; index?: number }[]; usage?: { total_tokens?: number } };
        const data = [...(body.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
        if (data.length !== batch.length || data.some((d) => d.embedding?.length !== EMBED_DIMENSIONS)) {
          throw new Error("embedding response malformed");
        }
        vectors.push(...data.map((d) => d.embedding!));
        tokens += body.usage?.total_tokens ?? 0;
      }
      return { vectors, tokens };
    },
  };
}

/** Splits message text into a few overlapping chunks (about 500 tokens each). */
export function chunkText(text: string, size = 2000, overlap = 200, maxChunks = 3): string[] {
  const clean = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  const chunks: string[] = [];
  for (let start = 0; start < clean.length && chunks.length < maxChunks; start += size - overlap) {
    chunks.push(clean.slice(start, start + size));
    if (start + size >= clean.length) break;
  }
  return chunks;
}
