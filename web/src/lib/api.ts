// Browser helper for the JSON API.

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    /** Seconds to wait, from Retry-After (429 responses). */
    public retryAfter: number | null = null,
    /** A safe label for an unexpected server error (see errorRef), or Vercel's error code. */
    public ref: string | null = null,
  ) {
    super(code);
  }
}

/** A short message for errors the user can wait out (429), or null for other errors. */
export function limitMessage(err: unknown): string | null {
  if (!(err instanceof ApiError) || err.status !== 429) return null;
  if (err.code === "ai_cap_reached") return "You've reached today's AI limit. It resets at midnight UTC.";
  if (err.code === "gmail_rate_limited") return "Gmail is busy right now. Try again in a few seconds.";
  const s = err.retryAfter ?? 60;
  return `Too many requests. Try again in ${s < 60 ? `${s} seconds` : `${Math.ceil(s / 60)} minutes`}.`;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string; ref?: string };
    const retry = Number(res.headers.get("retry-after"));
    // A function that ran out of time or crashed gets Vercel's own error page, named in this header.
    const ref = body.ref ?? res.headers.get("x-vercel-error");
    throw new ApiError(res.status, body.error ?? "error", Number.isFinite(retry) && retry > 0 ? retry : null, ref ? ref.replace(/[^A-Za-z0-9_]/g, "").slice(0, 40) : null);
  }
  return (await res.json()) as T;
}

/** "Error 504 · FUNCTION_INVOCATION_TIMEOUT": what to quote when reporting a failure. */
export function errorLabel(err: unknown): string {
  if (err instanceof ApiError) return `Error ${err.status} · ${err.ref ?? err.code}`;
  if (err instanceof TypeError) return "Network error";
  return `Error · ${String((err as Error)?.name ?? "unknown").replace(/[^A-Za-z0-9_]/g, "").slice(0, 40)}`;
}
