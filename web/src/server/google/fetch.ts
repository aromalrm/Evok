import "server-only";

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
    /** D84: when Gmail said to try again ("Retry after <time>" on a rate limit), if it said. */
    public retryAt: Date | null = null,
  ) {
    super(`Google API error ${status}${reason ? ` (${reason})` : ""}`);
  }
}

/** Gmail reports its per-user rate limits as 403 with these reasons; they clear in seconds. */
export const RATE_LIMIT_REASONS = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

/** Gmail said "too many requests" (429, or 403 with a rate-limit reason). */
export function isGmailRateLimit(err: unknown): err is GoogleApiError {
  return err instanceof GoogleApiError && (err.status === 429 || (err.status === 403 && RATE_LIMIT_REASONS.has(err.reason)));
}

type ErrorBody = { error?: string | { status?: string; message?: string; errors?: { reason?: string; message?: string }[] } };

/**
 * D84: the "Retry after 2026-12-29T09:50:00.000Z" time Gmail adds to a per-user rate limit. Only
 * that timestamp is read from the message; it holds no mail data. Ignored if not in the next day.
 */
export function retryAtFrom(body: ErrorBody, now = Date.now()): Date | null {
  if (!body.error || typeof body.error === "string") return null;
  for (const text of [body.error.message, ...(body.error.errors ?? []).map((e) => e.message)]) {
    const m = /Retry after (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)/.exec(text ?? "");
    if (!m) continue;
    const at = new Date(m[1]);
    if (!Number.isNaN(at.getTime()) && at.getTime() > now && at.getTime() < now + 86_400_000) return at;
  }
  return null;
}

/** A refusal whose retry time is far off: waiting inside this request would not help. */
async function retryIsFarOff(res: Response): Promise<boolean> {
  if (res.status !== 429 && res.status !== 403) return false;
  try {
    const at = retryAtFrom((await res.clone().json()) as ErrorBody);
    return !!at && at.getTime() - Date.now() > 15_000;
  } catch {
    return false;
  }
}

async function isRateLimited403(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    const body = (await res.clone().json()) as { error?: { errors?: { reason?: string }[] } };
    return RATE_LIMIT_REASONS.has(body.error?.errors?.[0]?.reason ?? "");
  } catch {
    return false;
  }
}

/** fetch with exponential backoff on 429, 5xx and Gmail's rate-limit 403s (PRD: sync step 5). */
export async function fetchWithBackoff(
  url: string,
  init: RequestInit,
  opts: { fetch?: typeof fetch; sleep?: Sleep; retries?: number } = {},
): Promise<Response> {
  const doFetch = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? realSleep;
  const retries = opts.retries ?? 4;
  for (let attempt = 0; ; attempt++) {
    let res: Response | null = null;
    try {
      res = await doFetch(url, init);
    } catch (err) {
      if (attempt >= retries) throw err;
    }
    if (res && res.status !== 429 && res.status < 500 && !(await isRateLimited403(res))) return res;
    if (res && (attempt >= retries || (await retryIsFarOff(res)))) return res;
    const delay = Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250);
    await sleep(delay);
  }
}

/** Reads a Google error response without echoing anything but the reason code. */
export async function toGoogleError(res: Response): Promise<GoogleApiError> {
  let reason = "";
  let retryAt: Date | null = null;
  try {
    const body = (await res.json()) as ErrorBody;
    if (typeof body.error === "string") reason = body.error;
    else reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? "";
    retryAt = retryAtFrom(body);
  } catch {
    /* ignore */
  }
  return new GoogleApiError(res.status, reason, retryAt);
}
