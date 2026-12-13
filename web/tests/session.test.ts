import { describe, expect, it } from "vitest";
import { createSessionToken, getSession, SESSION_COOKIE, verifySessionToken } from "@/server/session";

const USER = "11111111-1111-4111-8111-111111111111";

describe("sessions", () => {
  it("signs and verifies a session", async () => {
    const token = await createSessionToken(USER);
    expect(await verifySessionToken(token)).toEqual({ userId: USER });
  });

  it("rejects expired tokens", async () => {
    const token = await createSessionToken(USER, new Date("2020-01-01T00:00:00Z"));
    expect(await verifySessionToken(token)).toBeNull();
  });

  it("rejects tampered tokens", async () => {
    const token = await createSessionToken(USER);
    const [h, , s] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ sub: "someone-else", iss: "evok", aud: "evok" })).toString("base64url");
    expect(await verifySessionToken(`${h}.${forged}.${s}`)).toBeNull();
  });

  it("reads the session from the cookie or a bearer header", async () => {
    const token = await createSessionToken(USER);
    const viaCookie = new Request("http://x/", { headers: { cookie: `a=1; ${SESSION_COOKIE}=${token}` } });
    const viaBearer = new Request("http://x/", { headers: { authorization: `Bearer ${token}` } });
    expect(await getSession(viaCookie)).toEqual({ userId: USER });
    expect(await getSession(viaBearer)).toEqual({ userId: USER });
    expect(await getSession(new Request("http://x/"))).toBeNull();
  });
});
