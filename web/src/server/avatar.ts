import "server-only";

/**
 * Profile photos (D60), kept in a private Supabase Storage bucket. Only the server reaches the
 * bucket, with the project's secret key; the browser gets a user's own photo through
 * GET /api/me/avatar, behind the session. One object per user, named by user id.
 */

export const AVATAR_BUCKET = "avatars";
/** The app uploads a 256 x 256 image of about 30 KB; this leaves room and stops abuse. */
export const MAX_AVATAR_BYTES = 200_000;

/** The app's URL for a user's photo; the version makes a new upload a new URL. */
export const avatarUrl = (updatedAt: Date | null) => (updatedAt ? `/api/me/avatar?v=${updatedAt.getTime()}` : null);

export type AvatarType = "image/jpeg" | "image/png" | "image/webp";

export class StorageError extends Error {
  name = "StorageError";
  constructor(public status: number) {
    super(`storage_${status}`);
  }
}

type StorageConfig = { url: string; key: string };

/** Null when SUPABASE_URL or SUPABASE_SECRET_KEY is not set: photo upload is then off. */
export function storageConfig(): StorageConfig | null {
  const url = process.env.SUPABASE_URL?.replace(/\/$/, "");
  const key = process.env.SUPABASE_SECRET_KEY;
  return url && key ? { url, key } : null;
}

/** The type the bytes really are, from their first bytes; null for anything else (SVG included). */
export function sniffImage(bytes: Uint8Array): AvatarType | null {
  const at = (i: number, ...b: number[]) => b.every((v, j) => bytes[i + j] === v);
  if (bytes.length >= 3 && at(0, 0xff, 0xd8, 0xff)) return "image/jpeg";
  if (bytes.length >= 8 && at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (bytes.length >= 12 && at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return "image/webp";
  return null;
}

function objectUrl(cfg: StorageConfig, userId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) throw new Error("invalid user id");
  return `${cfg.url}/storage/v1/object/${AVATAR_BUCKET}/${userId}`;
}

const auth = (cfg: StorageConfig) => ({ apikey: cfg.key, Authorization: `Bearer ${cfg.key}` });

export async function putAvatar(cfg: StorageConfig, userId: string, bytes: Uint8Array, type: AvatarType, f: typeof fetch = fetch): Promise<void> {
  const res = await f(objectUrl(cfg, userId), {
    method: "POST",
    headers: { ...auth(cfg), "Content-Type": type, "x-upsert": "true", "Cache-Control": "no-cache" },
    body: bytes as BodyInit,
  });
  if (!res.ok) throw new StorageError(res.status);
}

/** The stored photo, or null if there is none. */
export async function getAvatar(cfg: StorageConfig, userId: string, f: typeof fetch = fetch): Promise<Uint8Array | null> {
  const res = await f(objectUrl(cfg, userId), { headers: auth(cfg), cache: "no-store" });
  if (res.status === 400 || res.status === 404) return null; // Storage answers 400 "not_found" for a missing object
  if (!res.ok) throw new StorageError(res.status);
  return new Uint8Array(await res.arrayBuffer());
}

/** Deletes the photo; a missing one is fine. */
export async function deleteAvatar(cfg: StorageConfig, userId: string, f: typeof fetch = fetch): Promise<void> {
  const res = await f(objectUrl(cfg, userId), { method: "DELETE", headers: auth(cfg) });
  if (!res.ok && res.status !== 400 && res.status !== 404) throw new StorageError(res.status);
}
