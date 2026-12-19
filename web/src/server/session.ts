import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@/db";
import { users } from "@/db/schema";
import { requireEnv } from "./env";

export const SESSION_COOKIE = "evok_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export type Session = { userId: string };

function secret(): Uint8Array {
  const value = requireEnv("SESSION_SECRET");
  if (value.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return new TextEncoder().encode(value);
}

/**
 * `version` is the user's session_version when the token is issued. Signing out raises it, so
 * every token issued before then stops working, on every device (D53). Tokens from before D53
 * carry no version and count as 0.
 */
export async function createSessionToken(userId: string, now = new Date(), version = 0): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({ sv: version })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("evok")
    .setAudience("evok")
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_TTL_SECONDS)
    .sign(secret());
}

type Token = { userId: string; version: number };

async function readToken(token: string): Promise<Token | null> {
  const key = secret(); // a missing secret is a config error, not "signed out"
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: "evok",
      audience: "evok",
      algorithms: ["HS256"],
    });
    if (!payload.sub) return null;
    const sv = payload.sv;
    if (sv !== undefined && (typeof sv !== "number" || !Number.isInteger(sv) || sv < 0)) return null;
    return { userId: payload.sub, version: sv ?? 0 };
  } catch {
    return null;
  }
}

/** Checks the signature and expiry only. Use getSession for requests: it also checks sign-out. */
export async function verifySessionToken(token: string): Promise<Session | null> {
  const t = await readToken(token);
  return t ? { userId: t.userId } : null;
}

function tokenFrom(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)) : null;
}

/** The user's current session version, or null when the user no longer exists (account deleted). */
async function currentVersion(userId: string): Promise<number | null | "no_db"> {
  const db = getDb();
  if (!db) return "no_db"; // nothing works without a database; routes answer 503 themselves
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return null;
  const [row] = await db.select({ v: users.sessionVersion }).from(users).where(eq(users.id, userId)).limit(1);
  return row ? row.v : null;
}

/**
 * Reads the session from the cookie (web) or an Authorization: Bearer header, and checks it was
 * not ended: the user still exists and has not signed out since the token was issued (D53).
 */
export async function getSession(request: Request): Promise<Session | null> {
  const raw = tokenFrom(request);
  const t = raw ? await readToken(raw) : null;
  if (!t) return null;
  const current = await currentVersion(t.userId);
  if (current === "no_db") return { userId: t.userId };
  return current === t.version ? { userId: t.userId } : null;
}

/** Ends every session of the user who sent this request (all devices). Returns whether one was ended. */
export async function endAllSessions(request: Request): Promise<boolean> {
  const raw = tokenFrom(request);
  const t = raw ? await readToken(raw) : null;
  const db = getDb();
  if (!t || !db || !/^[0-9a-f-]{36}$/i.test(t.userId)) return false;
  // Only a still-valid session may end the others: an old, already-ended token does nothing.
  const bumped = await db
    .update(users)
    .set({ sessionVersion: sql`${users.sessionVersion} + 1` })
    .where(and(eq(users.id, t.userId), eq(users.sessionVersion, t.version)))
    .returning({ id: users.id });
  return bumped.length > 0;
}

export function sessionCookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: SESSION_TTL_SECONDS };
}
