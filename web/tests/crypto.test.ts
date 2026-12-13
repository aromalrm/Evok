import { describe, expect, it } from "vitest";
import { decrypt, encrypt, encryptOptional } from "@/server/crypto";

describe("encryption at rest", () => {
  it("round-trips text, including unicode", () => {
    const secret = "refresh-token ✓ — नमस्ते";
    expect(decrypt(encrypt(secret))).toBe(secret);
  });

  it("never stores plaintext and uses a fresh IV each time", () => {
    const a = encrypt("same input");
    const b = encrypt("same input");
    expect(a).not.toContain("same input");
    expect(a).not.toBe(b);
  });

  it("rejects tampered ciphertext", () => {
    const parts = encrypt("hello").split(".");
    parts[3] = Buffer.from("evil").toString("base64url");
    expect(() => decrypt(parts.join("."))).toThrow();
  });

  it("fails with a different key", () => {
    const payload = encrypt("hello");
    const original = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
    try {
      expect(() => decrypt(payload)).toThrow();
    } finally {
      process.env.ENCRYPTION_KEY = original;
    }
  });

  it("encryptOptional keeps empty values null", () => {
    expect(encryptOptional(null)).toBeNull();
    expect(encryptOptional("")).toBeNull();
  });
});
