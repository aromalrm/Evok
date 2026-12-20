import { describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { fetchWithBackoff } from "@/server/google/fetch";
import {
  buildAuthUrl,
  GoogleAuthExpiredError,
  hasRequiredScopes,
  refreshAccessToken,
  verifyIdToken,
} from "@/server/google/oauth";

const noSleep = async () => {};

describe("fetchWithBackoff", () => {
  it("retries 429 and 5xx, then succeeds", async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const sleep = vi.fn(noSleep);
    const res = await fetchWithBackoff("https://x", {}, { fetch: f, sleep });
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("does not retry 4xx other than 429", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 404 }));
    expect((await fetchWithBackoff("https://x", {}, { fetch: f, sleep: noSleep })).status).toBe(404);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("gives up after the retry limit", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 500 }));
    const res = await fetchWithBackoff("https://x", {}, { fetch: f, sleep: noSleep, retries: 2 });
    expect(res.status).toBe(500);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("Google OAuth", () => {
  it("asks only for the PRD scopes, offline access and a state", () => {
    const url = new URL(buildAuthUrl("http://localhost:3000/api/auth/google/callback", "s123"));
    expect(url.searchParams.get("scope")).toBe(
      "openid email profile https://www.googleapis.com/auth/gmail.modify",
    );
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("state")).toBe("s123");
  });

  it("requires gmail.modify", () => {
    expect(hasRequiredScopes("openid email https://www.googleapis.com/auth/gmail.modify")).toBe(true);
    expect(hasRequiredScopes("openid email profile")).toBe(false);
  });

  it("maps invalid_grant to an expired-login error", async () => {
    const f = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ error: "invalid_grant" }, { status: 400 }));
    await expect(refreshAccessToken("rt", f)).rejects.toBeInstanceOf(GoogleAuthExpiredError);
  });

  it("verifies ID tokens: issuer, audience, verified email", async () => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    const jwks = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" }] });
    const sign = (claims: Record<string, unknown>, aud = process.env.GOOGLE_CLIENT_ID!) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: "RS256", kid: "k1" })
        .setIssuer("https://accounts.google.com")
        .setAudience(aud)
        .setSubject("google-sub-1")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);

    const good = await sign({ email: "Me@Example.com", email_verified: true, name: "Me" });
    expect(await verifyIdToken(good, jwks)).toEqual({ sub: "google-sub-1", email: "me@example.com", name: "Me" });

    await expect(verifyIdToken(await sign({ email: "a@b.c", email_verified: true }, "other-client"), jwks)).rejects.toThrow();
    await expect(verifyIdToken(await sign({ email: "a@b.c", email_verified: false }), jwks)).rejects.toThrow();
  });
});

describe("Gmail rate limits", () => {
  const rateLimited = () =>
    Response.json({ error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] } }, { status: 403 });
  it("retries a rate-limit 403, then succeeds", async () => {
    let n = 0;
    const f = (async () => (++n < 3 ? rateLimited() : Response.json({ ok: true }))) as typeof fetch;
    const res = await fetchWithBackoff("https://x", {}, { fetch: f, sleep: async () => {} });
    expect(res.status).toBe(200);
    expect(n).toBe(3);
  });
  it("does not retry other 403s", async () => {
    let n = 0;
    const f = (async () => {
      n++;
      return Response.json({ error: { errors: [{ reason: "insufficientPermissions" }] } }, { status: 403 });
    }) as typeof fetch;
    expect((await fetchWithBackoff("https://x", {}, { fetch: f, sleep: async () => {} })).status).toBe(403);
    expect(n).toBe(1);
  });
});
