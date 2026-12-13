import "server-only";

export type Sleep = (ms: number) => Promise<void>;
export const realSleep: Sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class GoogleApiError extends Error {
  constructor(
    public status: number,
    public reason: string,
  ) {
    super(`Google API error ${status}${reason ? ` (${reason})` : ""}`);
  }
}

/** fetch with exponential backoff on 429 and 5xx (PRD: sync step 5). */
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
    if (res && res.status !== 429 && res.status < 500) return res;
    if (res && attempt >= retries) return res;
    const delay = Math.min(500 * 2 ** attempt, 8000) + Math.floor(Math.random() * 250);
    await sleep(delay);
  }
}

/** Reads a Google error response without echoing anything but the reason code. */
export async function toGoogleError(res: Response): Promise<GoogleApiError> {
  let reason = "";
  try {
    const body = (await res.json()) as { error?: string | { status?: string; errors?: { reason?: string }[] } };
    if (typeof body.error === "string") reason = body.error;
    else reason = body.error?.errors?.[0]?.reason ?? body.error?.status ?? "";
  } catch {
    /* ignore */
  }
  return new GoogleApiError(res.status, reason);
}
