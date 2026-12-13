import "server-only";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { requireEnv } from "../env";

let jwks: JWTVerifyGetKey | null = null;

/** Test hook: verify against local keys instead of Google's. */
export function setPubSubKeysForTesting(keys: JWTVerifyGetKey | null) {
  jwks = keys;
}

export function pubsubAudience(): string {
  return process.env.PUBSUB_AUDIENCE || `${requireEnv("APP_URL").replace(/\/$/, "")}/api/webhooks/gmail`;
}

/**
 * Verifies the OIDC token Pub/Sub attaches to push requests: signed by Google, meant for this
 * endpoint, and issued to the service account we configured on the subscription.
 */
export async function verifyPubSubToken(authorization: string | null): Promise<boolean> {
  const expectedEmail = requireEnv("PUBSUB_SERVICE_ACCOUNT").toLowerCase();
  const audience = pubsubAudience();
  if (!authorization?.startsWith("Bearer ")) return false;
  jwks ??= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
  try {
    const { payload } = await jwtVerify(authorization.slice(7), jwks, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience,
    });
    return payload.email_verified === true && String(payload.email).toLowerCase() === expectedEmail;
  } catch {
    return false;
  }
}

export type GmailPush = { emailAddress: string; historyId: string };

/** Decodes the Gmail notification inside a Pub/Sub push body; null if malformed. */
export function parsePush(body: unknown): GmailPush | null {
  const data = (body as { message?: { data?: unknown } })?.message?.data;
  if (typeof data !== "string") return null;
  try {
    const parsed = JSON.parse(Buffer.from(data, "base64").toString("utf8")) as Partial<GmailPush>;
    if (typeof parsed.emailAddress !== "string" || parsed.historyId === undefined) return null;
    return { emailAddress: parsed.emailAddress.toLowerCase(), historyId: String(parsed.historyId) };
  } catch {
    return null;
  }
}
