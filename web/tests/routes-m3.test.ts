import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads } from "@/db/schema";
import { setPubSubKeysForTesting } from "@/server/google/pubsub";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

const oauth = vi.hoisted(() => ({ exchangeCode: vi.fn(), verifyIdToken: vi.fn() }));
vi.mock("@/server/google/oauth", async (orig) => ({
  ...(await orig<typeof import("@/server/google/oauth")>()),
  exchangeCode: oauth.exchangeCode,
  verifyIdToken: oauth.verifyIdToken,
}));

const { POST: webhook } = await import("@/app/api/webhooks/gmail/route");
const { GET: tick } = await import("@/app/api/cron/tick/route");
const { GET: renew } = await import("@/app/api/cron/renew-watch/route");
const { GET: callback } = await import("@/app/api/auth/google/callback/route");

const BASE = "http://localhost:3000";
const SA = "evok-push@proj.iam.gserviceaccount.com";
const SECRET = "cron-secret-for-tests-123";
let privateKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  setPubSubKeysForTesting(createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k", alg: "RS256" }] }));
});

beforeEach(async () => {
  db = await createTestDb();
  process.env.PUBSUB_SERVICE_ACCOUNT = SA;
  process.env.CRON_SECRET = SECRET;
  delete process.env.GMAIL_PUBSUB_TOPIC;
});
afterEach(() => vi.unstubAllGlobals());

const token = (claims: Record<string, unknown> = {}, aud = `${BASE}/api/webhooks/gmail`) =>
  new SignJWT({ email: SA, email_verified: true, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k" })
    .setIssuer("https://accounts.google.com")
    .setAudience(aud)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);

const push = (auth: string | null, emailAddress = "me@example.com") =>
  new Request(`${BASE}/api/webhooks/gmail`, {
    method: "POST",
    headers: auth ? { authorization: auth } : {},
    body: JSON.stringify({
      message: { data: Buffer.from(JSON.stringify({ emailAddress, historyId: 150 })).toString("base64"), messageId: "1" },
      subscription: "projects/p/subscriptions/s",
    }),
  });

async function importedAccount() {
  const { user, account } = await createUser(db, "me@example.com");
  await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
  const mail = [{ id: "new1", messages: [fakeMessage({ id: "n1", threadId: "new1", subject: "Pushed!" })] }];
  vi.stubGlobal(
    "fetch",
    fakeGoogle(mail, { history: [{ historyId: "150", history: [{ id: "120", messagesAdded: [{ message: { id: "n1", threadId: "new1" } }] }] }] }).fetch,
  );
  return { user, account };
}

describe("POST /api/webhooks/gmail", () => {
  it("syncs new mail on a valid, Google-signed push", async () => {
    await importedAccount();
    const res = await webhook(push(`Bearer ${await token()}`));
    expect(res.status).toBe(204);
    expect((await db.select().from(threads)).map((t) => t.subject)).toEqual(["Pushed!"]);
  });

  it.each([
    ["no token", async () => null],
    ["garbage token", async () => "Bearer not-a-jwt"],
    ["wrong service account", async () => `Bearer ${await token({ email: "attacker@evil.iam.gserviceaccount.com" })}`],
    ["unverified email", async () => `Bearer ${await token({ email_verified: false })}`],
    ["wrong audience", async () => `Bearer ${await token({}, "https://someone-else.example/hook")}`],
  ])("rejects %s with 401 and syncs nothing", async (_name, auth) => {
    await importedAccount();
    const res = await webhook(push(await auth()));
    expect(res.status).toBe(401);
    expect(await db.select().from(threads)).toHaveLength(0);
  });

  it("acks pushes for unknown addresses and malformed bodies", async () => {
    await importedAccount();
    expect((await webhook(push(`Bearer ${await token()}`, "nobody@example.com"))).status).toBe(204);
    const bad = new Request(`${BASE}/api/webhooks/gmail`, {
      method: "POST",
      headers: { authorization: `Bearer ${await token()}` },
      body: "{}",
    });
    expect((await webhook(bad)).status).toBe(204);
  });

  it("503 when the push service account is not configured", async () => {
    delete process.env.PUBSUB_SERVICE_ACCOUNT;
    expect((await webhook(push(`Bearer ${await token()}`))).status).toBe(503);
  });
});

describe("cron endpoints", () => {
  const cronReq = (path: string, auth?: string) =>
    new Request(`${BASE}${path}`, { headers: auth ? { authorization: auth } : {} });

  it.each([
    ["/api/cron/tick", tick],
    ["/api/cron/renew-watch", renew],
  ])("%s requires the cron secret", async (path, handler) => {
    expect((await handler(cronReq(path))).status).toBe(401);
    expect((await handler(cronReq(path, "Bearer wrong-secret-xxxxxxxx"))).status).toBe(401);
  });

  it("503 when CRON_SECRET is not set", async () => {
    delete process.env.CRON_SECRET;
    expect((await tick(cronReq("/api/cron/tick", "Bearer anything"))).status).toBe(503);
  });

  it("tick polls Gmail and imports new mail", async () => {
    await importedAccount();
    const res = await tick(cronReq("/api/cron/tick", `Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect((await res.json()).accounts).toEqual({ synced: 1, failed: 0, needsReauth: 0, cooled: 0, paced: 0 });
    expect(await db.select().from(threads)).toHaveLength(1);
  });

  it("renew-watch is skipped without a topic, and renews with one", async () => {
    await importedAccount();
    const retention = { trimmed: 0, search: 0, vectors: 0, recompressed: 0, done: true };
    expect(await (await renew(cronReq("/api/cron/renew-watch", `Bearer ${SECRET}`))).json()).toEqual({
      retention,
      skipped: "GMAIL_PUBSUB_TOPIC not set",
    });
    process.env.GMAIL_PUBSUB_TOPIC = "projects/p/topics/t";
    expect(await (await renew(cronReq("/api/cron/renew-watch", `Bearer ${SECRET}`))).json()).toEqual({ retention, renewed: 1, failed: 0 });
  });
});

describe("sign-in starts the Gmail watch", () => {
  const signIn = () =>
    callback(new NextRequest(`${BASE}/api/auth/google/callback?code=c&state=s`, { headers: { cookie: "evok_oauth_state=s" } }));

  beforeEach(() => {
    oauth.exchangeCode.mockResolvedValue({
      access_token: "a",
      expires_in: 3600,
      refresh_token: "rt",
      id_token: "id",
      scope: "openid email profile https://www.googleapis.com/auth/gmail.modify",
    });
    oauth.verifyIdToken.mockResolvedValue({ sub: "g-1", email: "me@example.com", name: "Me" });
  });

  it("calls users.watch on every sign-in when a topic is configured", async () => {
    process.env.GMAIL_PUBSUB_TOPIC = "projects/p/topics/t";
    const google = fakeGoogle([], { historyId: "777" });
    vi.stubGlobal("fetch", google.fetch);
    await signIn();
    await signIn();
    expect(google.requests.filter((r) => r.url.endsWith("/watch"))).toHaveLength(2);
    const [a] = await db.select().from(accounts);
    expect(a.historyId).toBe("777");
    expect(a.watchExpiresAt).not.toBeNull();
  });

  it("still signs in if the watch fails", async () => {
    process.env.GMAIL_PUBSUB_TOPIC = "projects/p/topics/t";
    const google = fakeGoogle([], { historyId: "777" });
    const failing = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith("/watch")) return Response.json({ error: { status: "PERMISSION_DENIED" } }, { status: 403 });
      return google.fetch(input, init);
    }) as typeof fetch;
    vi.stubGlobal("fetch", failing);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await signIn();
    expect(res.headers.get("location")).toBe(`${BASE}/`);
    expect((await db.select().from(accounts))[0].historyId).toBe("777");
  });
});
