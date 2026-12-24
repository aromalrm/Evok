import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { requireEnv } from "./env";
import { pinnedFetch, readCapped, safeFetch, type GuardDeps } from "./guarded-fetch";
import { resolvesToPublic } from "./unsubscribe";

/**
 * D70: pictures in emails show straight away, as in Gmail, loaded through Evok's server, so the
 * sender never sees the user's IP address or device (they can still tell the email was opened).
 * Each picture's address is signed for that user when the email is shown, so the proxy only
 * fetches pictures from the user's own emails; the fetch itself uses the shared guard (public
 * addresses only, pinned DNS, redirects checked, time and size capped). Nothing is stored.
 */

export type EmailImage = { body: Uint8Array; type: string };

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/svg+xml", "image/x-icon", "image/vnd.microsoft.icon"]);
/** Under Vercel's 4.5 MB response limit. */
export const MAX_EMAIL_IMAGE_BYTES = 4_000_000;
const MAX_URL = 2048;

function signingKey(): string {
  return requireEnv("SESSION_SECRET");
}

export function imageSignature(userId: string, url: string): string {
  return createHmac("sha256", signingKey()).update(`email-image\n${userId}\n${url}`).digest("base64url").slice(0, 24);
}

export function validImageSignature(userId: string, url: string, sig: string): boolean {
  const want = Buffer.from(imageSignature(userId, url));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The proxied address for a picture in one of this user's emails, or null for anything but http(s). */
export function proxiedImageUrl(userId: string, url: string): string | null {
  const u = url.trim();
  if (u.length > MAX_URL || !/^https?:\/\//i.test(u)) return null;
  return `/api/img?u=${encodeURIComponent(u)}&s=${imageSignature(userId, u)}`;
}

const defaults: GuardDeps = { fetch: pinnedFetch, isPublic: resolvesToPublic };

export async function fetchEmailImage(url: string, deps: GuardDeps = defaults): Promise<EmailImage | null> {
  const got = await safeFetch(url, deps, { accept: "image/*", allowHttp: true, timeoutMs: 6000 });
  if (!got) return null;
  const type = (got.res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!IMAGE_TYPES.has(type)) {
    void got.res.body?.cancel().catch(() => {});
    return null;
  }
  const body = await readCapped(got.res, MAX_EMAIL_IMAGE_BYTES + 1);
  if (body.length === 0 || body.length > MAX_EMAIL_IMAGE_BYTES) return null;
  return { body, type: type === "image/vnd.microsoft.icon" ? "image/x-icon" : type };
}
