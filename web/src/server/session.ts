import "server-only";
import { SignJWT, jwtVerify } from "jose";
import { requireEnv } from "./env";

export const SESSION_COOKIE = "evok_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

export type Session = { userId: string };

function secret(): Uint8Array {
  const value = requireEnv("SESSION_SECRET");
  if (value.length < 32) throw new Error("SESSION_SECRET must be at least 32 characters");
  return new TextEncoder().encode(value);
}

export async function createSessionToken(userId: string, now = new Date()): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("evok")
    .setAudience("evok")
    .setIssuedAt(iat)
    .setExpirationTime(iat + SESSION_TTL_SECONDS)
    .sign(secret());
}

export async function verifySessionToken(token: string): Promise<Session | null> {
  const key = secret(); // a missing secret is a config error, not "signed out"
  try {
    const { payload } = await jwtVerify(token, key, {
      issuer: "evok",
      audience: "evok",
      algorithms: ["HS256"],
    });
    return payload.sub ? { userId: payload.sub } : null;
  } catch {
    return null;
  }
}

/** Reads the session from the cookie (web) or an Authorization: Bearer header (mobile, later). */
export async function getSession(request: Request): Promise<Session | null> {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return verifySessionToken(auth.slice(7));
  const cookie = request.headers.get("cookie") ?? "";
  const match = cookie.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return match ? verifySessionToken(decodeURIComponent(match.slice(SESSION_COOKIE.length + 1))) : null;
}

export function sessionCookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: SESSION_TTL_SECONDS };
}
