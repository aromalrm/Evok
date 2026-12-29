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
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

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
const { POST: first } = await import("@/app/api/sync/first/route");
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
    expect(await res.json()).toEqual({ user: { email: "me@example.com", name: "me", tonePreference: null, notifyThreshold: null, avatarUrl: null }, photoUpload: false, account: { backfillCompletedAt: null }, accounts: [{ id: expect.any(String), email: "me@example.com", backfillCompletedAt: null, gmailLimited: false }], push: { publicKey: null } });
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

  it("POST /api/sync/first shows the newest cards from headers only, before the full import", async () => {
    const { user } = await createUser(db, "me@example.com");
    const google = fakeGoogle(mail, { pageSize: 10 });
    vi.stubGlobal("fetch", google.fetch);

    const res = await first(await authed("/api/sync/first", user.id, { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ threadsSynced: 2 });
    const gets = google.requests.filter((r) => /\/threads\/[^/?]+\?/.test(r.url));
    expect(gets.length).toBe(2);
    expect(gets.every((r) => new URL(r.url).searchParams.get("format") === "metadata")).toBe(true);
    const body = await (await feed(await authed("/api/feed", user.id))).json();
    expect(body.items).toHaveLength(2);
    // The import is not marked done: the app runs the full import in the background next.
    const [acc] = await db.select().from(accounts);
    expect(acc.backfillCompletedAt).toBeNull();
  });

  it("POST /api/sync/first needs a session", async () => {
    const res = await first(new NextRequest(`${BASE}/api/sync/first`, { method: "POST" }));
    expect(res.status).toBe(401);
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

describe("POST /api/auth/logout (D53: sign out everywhere)", () => {
  const meWith = (token: string) => me(new NextRequest(`${BASE}/api/me`, { headers: { cookie: `${SESSION_COOKIE}=${token}` } }));
  const logoutWith = (token?: string) =>
    logout(new NextRequest(`${BASE}/api/auth/logout`, { method: "POST", headers: token ? { cookie: `${SESSION_COOKIE}=${token}` } : {} }));

  it("clears the session cookie, even with no session", async () => {
    const res = await logoutWith();
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=;`);
  });

  it("ends this session and every other device's, at once", async () => {
    const { user } = await createUser(db, "me@example.com");
    const laptop = await createSessionToken(user.id);
    const phone = await createSessionToken(user.id);
    expect((await meWith(laptop)).status).toBe(200);
    expect((await meWith(phone)).status).toBe(200);

    expect((await logoutWith(laptop)).status).toBe(204);
    expect((await meWith(laptop)).status).toBe(401); // a copied cookie no longer works
    expect((await meWith(phone)).status).toBe(401);
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row.sessionVersion).toBe(1);

    // An already-ended token can't sign the user out again.
    await logoutWith(phone);
    expect((await db.select().from(users).where(eq(users.id, user.id)))[0].sessionVersion).toBe(1);
    // A token issued after sign-out works.
    expect((await meWith(await createSessionToken(user.id, new Date(), 1))).status).toBe(200);
  });

  it("keeps tokens issued before D53 (no version) working until the first sign-out", async () => {
    const { SignJWT } = await import("jose");
    const { user } = await createUser(db, "me@example.com");
    const iat = Math.floor(Date.now() / 1000);
    const legacy = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuer("evok")
      .setAudience("evok")
      .setIssuedAt(iat)
      .setExpirationTime(iat + 3600)
      .sign(new TextEncoder().encode(process.env.SESSION_SECRET!));
    expect((await meWith(legacy)).status).toBe(200);
    await logoutWith(legacy);
    expect((await meWith(legacy)).status).toBe(401);
  });

  it("a deleted user's token stops working", async () => {
    const { user } = await createUser(db, "me@example.com");
    const token = await createSessionToken(user.id);
    await db.delete(users).where(eq(users.id, user.id));
    expect((await meWith(token)).status).toBe(401);
  });

  it("signing in again after sign-out issues a token that works", async () => {
    oauth.exchangeCode.mockResolvedValue({
      access_token: "a",
      expires_in: 3600,
      refresh_token: "real-refresh-token",
      id_token: "id",
      scope: "openid email profile https://www.googleapis.com/auth/gmail.modify",
    });
    oauth.verifyIdToken.mockResolvedValue({ sub: "g-1", email: "me@example.com", name: "Me" });
    vi.stubGlobal("fetch", fakeGoogle([], { historyId: "1" }).fetch);
    const signIn = async () => {
      const res = await callback(new NextRequest(`${BASE}/api/auth/google/callback?code=c&state=s`, { headers: { cookie: "evok_oauth_state=s" } }));
      return decodeURIComponent(res.headers.get("set-cookie")!.match(new RegExp(`${SESSION_COOKIE}=([^;]+)`))![1]);
    };
    const first = await signIn();
    expect((await meWith(first)).status).toBe(200);
    await logoutWith(first);
    expect((await meWith(first)).status).toBe(401);
    const second = await signIn();
    expect((await meWith(second)).status).toBe(200);
  });
});

describe("error labels (shown in the app to diagnose failures)", () => {
  it("names the error class and code, never the message", async () => {
    const { errorRef } = await import("@/server/http");
    const { GoogleApiError } = await import("@/server/google/fetch");
    expect(errorRef(new GoogleApiError(403, "insufficientPermissions"))).toBe("gmail_403_insufficientPermissions");
    expect(errorRef(Object.assign(new Error("Subject: secret"), { name: "PostgresError", code: "57014" }))).toBe("PostgresError_57014");
    const t = new Error("Subject: secret");
    t.name = "TimeoutError";
    expect(errorRef(t)).toBe("TimeoutError");
    expect(errorRef(null)).toBe("unknown");
  });

  it("the client quotes the status and label", async () => {
    const { ApiError, errorLabel } = await import("@/lib/api");
    expect(errorLabel(new ApiError(504, "error", null, "FUNCTION_INVOCATION_TIMEOUT"))).toBe("Error 504 · FUNCTION_INVOCATION_TIMEOUT");
    expect(errorLabel(new ApiError(500, "internal_error"))).toBe("Error 500 · internal_error");
    expect(errorLabel(new TypeError("Failed to fetch"))).toBe("Network error");
  });
});
