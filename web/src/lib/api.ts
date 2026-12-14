// Browser helper for the JSON API.

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    /** Seconds to wait, from Retry-After (429 responses). */
    public retryAfter: number | null = null,
  ) {
    super(code);
  }
}

/** A short message for errors the user can wait out (429), or null for other errors. */
export function limitMessage(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  if (err.code === "ai_cap_reached") return "You've reached today's AI limit. It resets at midnight UTC.";
  const s = err.retryAfter ?? 60;
  return `Too many requests. Try again in ${s < 60 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`}.`;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    const retry = Number(res.headers.get("retry-after"));
    throw new ApiError(res.status, body.error ?? "error", Number.isFinite(retry) && retry > 0 ? retry : null);
  }
  return (await res.json()) as T;
}
