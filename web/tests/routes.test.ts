import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads, users } from "@/db/schema";
import { decrypt } from "@/server/crypto";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ getDb: () => db, getDbPing: () => null }));

const oauth = vi.hoisted(() => ({
  exchangeCode: vi.fn(),
  verifyIdToken: vi.fn(),
}));
vi.mock("@/server/google/oauth", async (orig) => ({
  ...(await orig<typeof import("@/server/google/oauth")>()),
  exchangeCode: oauth.exchangeCode,
  verifyIdToken: oauth.verifyIdToken,
}));

const { GET: feed } = await import("@/app/api/feed/route");
const { GET: me } = await import("@/app/api/me/route");
const { POST: backfill } = await import("@/app/api/sync/backfill/route");
const { GET: start } = await import("@/app/api/auth/google/start/route");
const { GET: callback } = await import("@/app/api/auth/google/callback/route");
const { POST: logout } = await import("@/app/api/auth/logout/route");

const BASE = "http://localhost:3000";

async function authed(path: string, userId: string, init: RequestInit = {}) {
  const token = await createSessionToken(userId);
  return new NextRequest(`${BASE}${path}`, {
    ...init,
    headers: { ...(init.headers as Record<string, string>), cookie: `${SESSION_COOKIE}=${token}` },
  } as ConstructorParameters<typeof NextRequest>[1]);
}

const mail = [
  { id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1", subject: "Invoice due", text: "pay" })] },
  { id: "t2", messages: [fakeMessage({ id: "m2", threadId: "t2", subject: "Lunch?", text: "hi" })] },
];

beforeEach(async () => {
  db = await createTestDb();
  oauth.exchangeCode.mockReset();
  oauth.verifyIdToken.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("auth required", () => {
  it.each([
    ["GET /api/feed", () => feed(new NextRequest(`${BASE}/api/feed`))],
    ["GET /api/me", () => me(new NextRequest(`${BASE}/api/me`))],
    ["POST /api/sync/backfill", () => backfill(new NextRequest(`${BASE}/api/sync/backfill`, { method: "POST", body: "{}" }))],
  ])("%s returns 401 without a session", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthenticated" });
  });
});

describe("GET /api/auth/google/start", () => {
  it("redirects to Google with a state cookie", async () => {
    const res = await start(new Request(`${BASE}/api/auth/google/start`));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location")!);
    expect(location.host).toBe("accounts.google.com");
    expect(location.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/google/callback`);
    const state = location.searchParams.get("state")!;
    expect(res.headers.get("set-cookie")).toContain(`evok_oauth_state=${state}`);
  });
});

describe("missing configuration", () => {
  it("start redirects with not_configured when Google keys are missing", async () => {
    const saved = process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_ID;
    try {
      const res = await start(new Request(`${BASE}/api/auth/google/start`));
      expect(res.headers.get("location")).toBe(`${BASE}/?auth_error=not_configured`);
    } finally {
      process.env.GOOGLE_CLIENT_ID = saved;
    }
  });

  it("signed-in endpoints return 503 server_not_configured when the session secret is missing", async () => {
    const { user } = await createUser(db, "me@example.com");
    const req = await authed("/api/me", user.id);
    const saved = process.env.SESSION_SECRET;
    delete process.env.SESSION_SECRET;
    try {
      const res = await me(req);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "server_not_configured" });
    } finally {
      process.env.SESSION_SECRET = saved;
    }
  });
});

describe("GET /api/auth/google/callback", () => {
  const cb = (query: string, stateCookie?: string) =>
    callback(
      new NextRequest(`${BASE}/api/auth/google/callback?${query}`, {
        headers: stateCookie ? { cookie: `evok_oauth_state=${stateCookie}` } : {},
      }),
    );

  it("rejects a state mismatch", async () => {
    const res = await cb("code=c&state=attacker", "real-state");
    expect(res.headers.get("location")).toBe(`${BASE}/?auth_error=state_mismatch`);
    expect(oauth.exchangeCode).not.toHaveBeenCalled();
  });

  it("reports a denied consent", async () => {
    const res = await cb("error=access_denied&state=s", "s");
    expect(res.headers.get("location")).toBe(`${BASE}/?auth_error=denied`);
  });

  it("rejects sign-ins without gmail.modify", async () => {
    oauth.exchangeCode.mockResolvedValue({ access_token: "a", expires_in: 3600, scope: "openid email", id_token: "x" });
    const res = await cb("code=c&state=s", "s");
    expect(res.headers.get("location")).toBe(`${BASE}/?auth_error=missing_scope`);
  });

  it("creates the user, encrypts the refresh token, saves historyId and sets a session", async () => {
    oauth.exchangeCode.mockResolvedValue({
      access_token: "a",
      expires_in: 3600,
      refresh_token: "real-refresh-token",
      id_token: "id",
      scope: "openid email profile https://www.googleapis.com/auth/gmail.modify",
    });
    oauth.verifyIdToken.mockResolvedValue({ sub: "g-1", email: "me@example.com", name: "Me" });
    vi.stubGlobal("fetch", fakeGoogle([], { historyId: "4242" }).fetch);

    const res = await cb("code=c&state=s", "s");
    expect(res.headers.get("location")).toBe(`${BASE}/`);
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=`);

    const [account] = await db.select().from(accounts);
    expect(account.googleSub).toBe("g-1");
    expect(account.historyId).toBe("4242");
    expect(account.refreshTokenEnc).not.toContain("real-refresh-token");
    expect(decrypt(account.refreshTokenEnc)).toBe("real-refresh-token");

    // Signing in again reuses the same user and account.
    await cb("code=c&state=s", "s");
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(accounts)).toHaveLength(1);
  });
});

describe("signed-in endpoints", () => {
  it("GET /api/me returns the user and backfill status", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await me(await authed("/api/me", user.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ user: { email: "me@example.com", name: "me", tonePreference: null, notifyThreshold: null }, account: { backfillCompletedAt: null }, accounts: [{ id: expect.any(String), email: "me@example.com", backfillCompletedAt: null }], push: { publicKey: null } });
  });

  it("POST /api/sync/backfill imports mail; GET /api/feed lists it", async () => {
    const { user } = await createUser(db, "me@example.com");
    vi.stubGlobal("fetch", fakeGoogle(mail, { pageSize: 10 }).fetch);

    const sync = await backfill(await authed("/api/sync/backfill", user.id, { method: "POST", body: "{}" }));
    expect(await sync.json()).toEqual({ nextCursor: null, threadsSynced: 2, done: true, accountId: expect.any(String), pendingAccounts: 0 });

    const res = await feed(await authed("/api/feed", user.id));
    const body = await res.json();
    expect(body.items.map((i: { subject: string }) => i.subject).sort()).toEqual(["Invoice due", "Lunch?"]);
  });

  it("POST /api/sync/backfill rejects a bad body", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await backfill(await authed("/api/sync/backfill", user.id, { method: "POST", body: '{"cursor":5}' }));
    expect(res.status).toBe(400);
  });

  it("GET /api/feed never shows another user's threads", async () => {
    const a = await createUser(db, "a@example.com");
    const b = await createUser(db, "b@example.com");
    vi.stubGlobal("fetch", fakeGoogle(mail, { pageSize: 10 }).fetch);
    await backfill(await authed("/api/sync/backfill", a.user.id, { method: "POST", body: "{}" }));
    expect(await db.select().from(threads).where(eq(threads.accountId, a.account.id))).toHaveLength(2);

    const res = await feed(await authed("/api/feed", b.user.id));
    expect((await res.json()).items).toEqual([]);
  });

  it("returns google_reauth when the Google login has expired", async () => {
    const { user } = await createUser(db, "me@example.com");
    vi.stubGlobal("fetch", (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as typeof fetch);
    const res = await backfill(await authed("/api/sync/backfill", user.id, { method: "POST", body: "{}" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "google_reauth" });
  });
});

describe("POST /api/auth/logout", () => {
  it("clears the session cookie", async () => {
    const res = await logout();
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=;`);
  });
});
