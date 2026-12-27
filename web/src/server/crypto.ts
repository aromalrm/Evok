import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";
import { requireEnv } from "./env";

// AES-256-GCM. Stored format: "v1.<iv>.<tag>.<ciphertext>", each part base64url.
// "v2" is the same, but the plaintext was Brotli-compressed before encryption (D75): encrypted
// data cannot be compressed afterwards, and email HTML shrinks several times when compressed.
const VERSION = "v1";
const COMPRESSED = "v2";

function key(): Buffer {
  const raw = Buffer.from(requireEnv("ENCRYPTION_KEY"), "base64");
  if (raw.length !== 32) throw new Error("ENCRYPTION_KEY must be 32 bytes, base64-encoded");
  return raw;
}

function seal(version: string, plain: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [version, iv, tag, ciphertext].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
}

export function encrypt(plaintext: string): string {
  return seal(VERSION, Buffer.from(plaintext, "utf8"));
}

/**
 * For large text such as email bodies: compressed, then encrypted (D75). Quality 5 is several
 * times faster than Brotli's best and nearly as small for HTML.
 */
export function encryptCompressed(plaintext: string): string {
  const packed = brotliCompressSync(Buffer.from(plaintext, "utf8"), {
    params: { [constants.BROTLI_PARAM_QUALITY]: 5, [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT },
  });
  return seal(COMPRESSED, packed);
}

/** Reads either format. */
export function decrypt(payload: string): string {
  const [version, iv, tag, ciphertext] = payload.split(".");
  if ((version !== VERSION && version !== COMPRESSED) || !iv || !tag || ciphertext === undefined) {
    throw new Error("Unrecognised ciphertext format");
  }
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  const plain = Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]);
  return (version === COMPRESSED ? brotliDecompressSync(plain) : plain).toString("utf8");
}

/** True when a stored value predates compression (D75), so the clean-up can rewrite it smaller. */
export const isUncompressed = (payload: string) => payload.startsWith(`${VERSION}.`);

export function encryptOptional(value: string | null | undefined): string | null {
  return value == null || value === "" ? null : encrypt(value);
}

export function encryptCompressedOptional(value: string | null | undefined): string | null {
  return value == null || value === "" ? null : encryptCompressed(value);
}
