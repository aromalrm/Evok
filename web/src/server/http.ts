import "server-only";
import { unstable_rethrow } from "next/navigation";
import { getDb, type Db } from "@/db";
import { getSession, type Session } from "./session";
import { ConfigError } from "./env";
import { GoogleAuthExpiredError } from "./google/oauth";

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

export function requireDb(): Db {
  const db = getDb();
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
      if (err instanceof ConfigError) {
        console.error("server not configured:", err.message);
        return jsonError(503, "server_not_configured");
      }
      console.error("unhandled route error", (err as Error)?.name, (err as Error)?.message?.slice(0, 200));
      return jsonError(500, "internal_error");
    }
  };
}
