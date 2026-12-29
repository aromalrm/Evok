import "server-only";
import { GmailBudgetError } from "./google/budget";
import { unstable_rethrow } from "next/navigation";
import { getDb, type Db } from "@/db";
import { getSession, type Session } from "./session";
import { ConfigError } from "./env";
import { GoogleAuthExpiredError } from "./google/oauth";
import { GoogleApiError, isGmailRateLimit } from "./google/fetch";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    /** Seconds, sent as Retry-After (429 responses). */
    public retryAfter?: number,
  ) {
    super(code);
  }
}

export function jsonError(status: number, code: string, retryAfter?: number): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (retryAfter !== undefined) headers["Retry-After"] = String(retryAfter);
  return Response.json(retryAfter === undefined ? { error: code } : { error: code, retryAfter }, { status, headers });
}

export async function requireSession(request: Request): Promise<Session> {
  const session = await getSession(request);
  if (!session) throw new HttpError(401, "unauthenticated");
  return session;
}

export function requireDb(pool = 1): Db {
  const db = getDb(pool);
  if (!db) throw new HttpError(503, "database_not_configured");
  return db;
}

/** Wraps a route handler: maps known errors to JSON responses, never leaks details. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (err) {
      unstable_rethrow(err); // let Next.js internal signals (e.g. "this route is dynamic") through
      if (err instanceof HttpError) return jsonError(err.status, err.code, err.retryAfter);
      if (err instanceof GoogleAuthExpiredError) return jsonError(401, "google_reauth");
      // D84: Evok's own Gmail allowance for this inbox is used for this minute.
      if (err instanceof GmailBudgetError) return jsonError(429, "gmail_rate_limited", err.retryAfter);
      if (isGmailRateLimit(err)) {
        // Google's reason code only (D81), so a busy Gmail can be told apart in the logs.
        console.warn("gmail busy", errorRef(err));
        // D87: Gmail's own retry time when it gave one (between 10 s and 30 min), else 60 s.
        const wait = err.retryAt ? Math.ceil((err.retryAt.getTime() - Date.now()) / 1000) : 60;
        return jsonError(429, "gmail_rate_limited", Math.min(Math.max(wait, 10), 1800));
      }
      if (err instanceof ConfigError) {
        console.error("server not configured:", err.message);
        return jsonError(503, "server_not_configured");
      }
      console.error("unhandled route error", (err as Error)?.name, (err as Error)?.message?.slice(0, 200));
      return Response.json({ error: "internal_error", ref: errorRef(err) }, { status: 500, headers: { "Cache-Control": "no-store" } });
    }
  };
}

/**
 * A short, safe label for an unexpected error, shown in the app so a failure can be diagnosed
 * without server logs: the error's class and, where there is one, a status or code from Gmail or
 * Postgres. Never the message, which could hold mail data. Letters, digits and _ only, 40 chars.
 */
export function errorRef(err: unknown): string {
  const clean = (s: unknown) => String(s ?? "").replace(/[^A-Za-z0-9_]/g, "").slice(0, 40);
  if (err instanceof GoogleApiError) return clean(`gmail_${err.status}_${err.reason}`);
  const e = err as { name?: unknown; code?: unknown } | null;
  const name = clean(e?.name) || "unknown";
  const code = typeof e?.code === "string" && /^[0-9A-Z]{5}$/.test(e.code) ? `_${e.code}` : ""; // Postgres SQLSTATE
  return clean(name + code);
}

/**
 * Reads the body but stops at `max` bytes. Content-Length alone is not enough: a chunked upload
 * has none, and would otherwise be read whole into memory before its size is checked.
 */
export async function readCapped(request: Request, max: number, tooLarge: string): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new HttpError(413, tooLarge);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}
