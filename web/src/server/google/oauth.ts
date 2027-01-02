import "server-only";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { requireEnv } from "../env";
import { fetchWithBackoff, toGoogleError } from "./fetch";

export const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/gmail.modify",
];
const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

/** The refresh token was revoked or expired: the user must sign in again. */
export class GoogleAuthExpiredError extends Error {}

/** D120: asked for only when the person first answers a calendar invite (calendar.ts). */
export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export function buildAuthUrl(
  redirectUri: string,
  state: string,
  opts: { chooseAccount?: boolean; calendar?: boolean; loginHint?: string } = {},
): string {
  const params = new URLSearchParams({
    client_id: requireEnv("GOOGLE_CLIENT_ID"),
    redirect_uri: redirectUri,
    response_type: "code",
    // D120: include_granted_scopes keeps Gmail; this adds the calendar for this account only.
    scope: [...GOOGLE_SCOPES, ...(opts.calendar ? [CALENDAR_EVENTS_SCOPE] : [])].join(" "),
    access_type: "offline",
    // Adding a second Gmail account must not silently reuse the browser's current Google account.
    prompt: opts.chooseAccount ? "consent select_account" : "consent",
    include_granted_scopes: "true",
    state,
  });
  if (opts.loginHint) params.set("login_hint", opts.loginHint);
  return `${AUTH_URL}?${params}`;
}

export type TokenResponse = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
  scope: string;
};

export async function exchangeCode(code: string, redirectUri: string, f: typeof fetch = fetch): Promise<TokenResponse> {
  const res = await fetchWithBackoff(
    TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: requireEnv("GOOGLE_CLIENT_ID"),
        client_secret: requireEnv("GOOGLE_CLIENT_SECRET"),
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    },
    { fetch: f },
  );
  if (!res.ok) throw await toGoogleError(res);
  return (await res.json()) as TokenResponse;
}

export async function refreshAccessToken(
  refreshToken: string,
  f: typeof fetch = fetch,
): Promise<{ accessToken: string; expiresAt: number }> {
  const res = await fetchWithBackoff(
    TOKEN_URL,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: requireEnv("GOOGLE_CLIENT_ID"),
        client_secret: requireEnv("GOOGLE_CLIENT_SECRET"),
        grant_type: "refresh_token",
      }),
    },
    { fetch: f },
  );
  if (!res.ok) {
    const err = await toGoogleError(res);
    if (err.reason === "invalid_grant") throw new GoogleAuthExpiredError("Google login expired");
    throw err;
  }
  const body = (await res.json()) as TokenResponse;
  return { accessToken: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
}

/** Revokes the grant behind a token (refresh or access). True when Google confirmed it. */
export async function revokeToken(token: string, f: typeof fetch = fetch): Promise<boolean> {
  const res = await fetchWithBackoff(REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  }, { fetch: f, retries: 2 });
  // 400 invalid_token means the grant is already gone, which is what we wanted.
  return res.ok || res.status === 400;
}

export type GoogleIdentity = { sub: string; email: string; name: string | null };

let jwks: JWTVerifyGetKey | null = null;

export async function verifyIdToken(idToken: string, keys?: JWTVerifyGetKey): Promise<GoogleIdentity> {
  jwks ??= createRemoteJWKSet(new URL(JWKS_URL));
  const { payload } = await jwtVerify(idToken, keys ?? jwks, {
    issuer: ["https://accounts.google.com", "accounts.google.com"],
    audience: requireEnv("GOOGLE_CLIENT_ID"),
  });
  if (!payload.sub || typeof payload.email !== "string" || payload.email_verified !== true) {
    throw new Error("Google ID token is missing a verified email");
  }
  return {
    sub: payload.sub,
    email: payload.email.toLowerCase(),
    name: typeof payload.name === "string" ? payload.name : null,
  };
}

export function hasCalendarScope(scope: string): boolean {
  return scope.split(" ").includes(CALENDAR_EVENTS_SCOPE);
}

export function hasRequiredScopes(scope: string): boolean {
  const granted = new Set(scope.split(" "));
  return granted.has("https://www.googleapis.com/auth/gmail.modify");
}
