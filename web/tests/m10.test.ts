import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads, users } from "@/db/schema";
import { AccountInUseError, MAX_ACCOUNTS, TooManyAccountsError, upsertGoogleAccount } from "@/server/accounts";
import type { Drafter } from "@/server/drafts/ai";
import { handlePush } from "@/server/sync/jobs";
import { gmailForAccount } from "@/server/accounts";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { addAccount, createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

const oauth = vi.hoisted(() => ({ exchangeCode: vi.fn(), verifyIdToken: vi.fn() }));
vi.mock("@/server/google/oauth", async (orig) => ({
  ...(await orig<typeof import("@/server/google/oauth")>()),
  exchangeCode: oauth.exchangeCode,
  verifyIdToken: oauth.verifyIdToken,
}));
const drafter = vi.hoisted(() => ({ current: null as Drafter | null }));
vi.mock("@/server/drafts/ai", async (orig) => ({ ...(await orig<typeof import("@/server/drafts/ai")>()), drafterFromEnv: () => drafter.current }));

const { GET: start } = await import("@/app/api/auth/google/start/route");
const { GET: callback } = await import("@/app/api/auth/google/callback/route");
const { POST: backfill } = await import("@/app/api/sync/backfill/route");
const { GET: me } = await import("@/app/api/me/route");
const { GET: feed } = await import("@/app/api/feed/route");
const { DELETE: disconnect } = await import("@/app/api/accounts/[id]/route");
const { POST: postDraft } = await import("@/app/api/drafts/route");
const { POST: postSend } = await import("@/app/api/drafts/[id]/send/route");

const BASE = "http://localhost:3000";
const GMAIL_SCOPE = "openid email profile https://www.googleapis.com/auth/gmail.modify";

async function req(path: string, userId: string | null, init: RequestInit & { cookies?: string[] } = {}) {
  const cookies = [...(init.cookies ?? [])];
  if (userId) cookies.push(`${SESSION_COOKIE}=${await createSessionToken(userId)}`);
  const headers: Record<string, string> = { "Content-Type": "application/json", ...(cookies.length ? { cookie: cookies.join("; ") } : {}) };
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (path: string, userId: string, body: unknown) => req(path, userId, { method: "POST", body: JSON.stringify(body) });

/** Routes each Google call to the fake mailbox of the account whose token made it. */
function mailboxes(boxes: Record<string, ReturnType<typeof fakeGoogle>>) {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      const refresh = new URLSearchParams(String(init?.body)).get("refresh_token")!;
      return Response.json({ access_token: `at:${refresh.replace("refresh-", "")}`, expires_in: 3600, scope: "", token_type: "Bearer" });
    }
    if (url.host === "oauth2.googleapis.com") {
      const token = new URLSearchParams(String(init?.body)).get("token")!;
      return boxes[token.replace("refresh-", "")].fetch(input, init);
    }
    const auth = (init?.headers as Record<string, string>).Authorization;
    return boxes[auth.replace("Bearer at:", "")].fetch(input, init);
  }) as typeof fetch;
}

const inbox = (email: string, n = 2) =>
  fakeGoogle(
    Array.from({ length: n }, (_, i) => ({
      id: `${email}-t${i}`,
      messages: [fakeMessage({ id: `${email}-m${i}`, threadId: `${email}-t${i}`, from: `Friend <friend${i}@example.org>`, to: email, subject: `To ${email} #${i}`, text: "hello", at: new Date(Date.now() - (i + 1) * 3600_000) })],
    })),
  );

beforeEach(async () => {
  db = await createTestDb();
  oauth.exchangeCode.mockReset();
  oauth.verifyIdToken.mockReset();
  drafter.current = null;
  delete process.env.OPENAI_API_KEY;
});
afterEach(() => vi.unstubAllGlobals());

describe("linking Google accounts (M10)", () => {
  const identity = (email: string) => ({ sub: `g-${email}`, email, name: email.split("@")[0] });

  it("adds a second account to the signed-in user, keeping their primary address", async () => {
    const { user } = await createUser(db, "me@example.com");
    const { userId, added } = await upsertGoogleAccount(db, identity("work@company.com"), "rt", { linkToUserId: user.id });
    expect(userId).toBe(user.id);
    expect(added).toBe(true);
    const rows = await db.select().from(accounts).where(eq(accounts.userId, user.id));
    expect(rows.map((a) => a.email).sort()).toEqual(["me@example.com", "work@company.com"]);

    // Signing in later with the second account opens the same Evok user and keeps its address.
    const again = await upsertGoogleAccount(db, identity("work@company.com"), undefined);
    expect(again.userId).toBe(user.id);
    const [u] = await db.select().from(users).where(eq(users.id, user.id));
    expect(u.email).toBe("me@example.com");
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("refuses an account another user already connected, and more than the limit", async () => {
    const a = await createUser(db, "a@example.com");
    await createUser(db, "b@example.com");
    await expect(upsertGoogleAccount(db, { sub: "sub-b@example.com", email: "b@example.com", name: "b" }, "rt", { linkToUserId: a.user.id })).rejects.toBeInstanceOf(AccountInUseError);

    for (let i = 1; i < MAX_ACCOUNTS; i++) await addAccount(db, a.user.id, `extra${i}@example.com`);
    await expect(upsertGoogleAccount(db, identity("one-too-many@example.com"), "rt", { linkToUserId: a.user.id })).rejects.toBeInstanceOf(TooManyAccountsError);
  });

  it("start ?mode=add needs a session and asks Google to choose an account", async () => {
    process.env.GOOGLE_CLIENT_ID = "client";
    const signedOut = await start(await req("/api/auth/google/start?mode=add", null));
    expect(signedOut.headers.get("location")).toBe(`${BASE}/?auth_error=signed_out`);

    const { user } = await createUser(db, "me@example.com");
    const res = await start(await req("/api/auth/google/start?mode=add", user.id));
    const location = new URL(res.headers.get("location")!);
    expect(location.searchParams.get("prompt")).toBe("consent select_account");
    expect(res.headers.get("set-cookie")).toContain("evok_oauth_mode=add");
  });

  it("the callback in add mode links the account and keeps the current session", async () => {
    const { user } = await createUser(db, "me@example.com");
    oauth.exchangeCode.mockResolvedValue({ access_token: "a", expires_in: 3600, refresh_token: "refresh-work@company.com", id_token: "id", scope: GMAIL_SCOPE });
    oauth.verifyIdToken.mockResolvedValue(identity("work@company.com"));
    vi.stubGlobal("fetch", fakeGoogle([], { historyId: "77" }).fetch);

    const res = await callback(await req("/api/auth/google/callback?code=c&state=s", user.id, { cookies: ["evok_oauth_state=s", "evok_oauth_mode=add"] }));
    expect(res.headers.get("location")).toBe(`${BASE}/?account_added=1`);
    expect(res.headers.get("set-cookie")).not.toMatch(new RegExp(`${SESSION_COOKIE}=[^;]`));
    const rows = await db.select().from(accounts).where(eq(accounts.userId, user.id));
    expect(rows).toHaveLength(2);
    expect(rows.find((a) => a.email === "work@company.com")?.historyId).toBe("77");
  });

  it("the callback reports an account connected elsewhere", async () => {
    const { user } = await createUser(db, "me@example.com");
    await createUser(db, "other@example.com");
    oauth.exchangeCode.mockResolvedValue({ access_token: "a", expires_in: 3600, refresh_token: "r", id_token: "id", scope: GMAIL_SCOPE });
    oauth.verifyIdToken.mockResolvedValue({ sub: "sub-other@example.com", email: "other@example.com", name: "o" });
    const res = await callback(await req("/api/auth/google/callback?code=c&state=s", user.id, { cookies: ["evok_oauth_state=s", "evok_oauth_mode=add"] }));
    expect(res.headers.get("location")).toBe(`${BASE}/?account_error=account_in_use`);
  });
});

describe("two inboxes in one stack (M10)", () => {
  async function setup() {
    const { user, account: primary } = await createUser(db, "me@example.com");
    const work = await addAccount(db, user.id, "work@company.com");
    const boxes = { "me@example.com": inbox("me@example.com"), "work@company.com": inbox("work@company.com") };
    vi.stubGlobal("fetch", mailboxes(boxes));
    return { user, primary, work, boxes };
  }

  async function importAll(userId: string) {
    let cursor: string | null = null;
    let accountId: string | null = null;
    let more = true;
    let pages = 0;
    while (more && pages++ < 20) {
      const res = await backfill(await post("/api/sync/backfill", userId, { cursor, accountId }));
      expect(res.status).toBe(200);
      const page = (await res.json()) as { nextCursor: string | null; accountId: string | null; pendingAccounts: number };
      cursor = page.nextCursor;
      accountId = cursor ? page.accountId : null;
      more = !!cursor || page.pendingAccounts > 0;
    }
  }

  it("imports every account; /api/me waits for all of them and lists them", async () => {
    const { user } = await setup();
    const before = (await (await me(await req("/api/me", user.id))).json()) as { account: { backfillCompletedAt: string | null }; accounts: { email: string }[] };
    expect(before.account.backfillCompletedAt).toBeNull();
    expect(before.accounts.map((a) => a.email)).toEqual(["me@example.com", "work@company.com"]);

    await importAll(user.id);
    const after = (await (await me(await req("/api/me", user.id))).json()) as { account: { backfillCompletedAt: string | null }; accounts: { backfillCompletedAt: string | null }[] };
    expect(after.account.backfillCompletedAt).not.toBeNull();
    expect(after.accounts.every((a) => a.backfillCompletedAt)).toBe(true);

    const items = ((await (await feed(await req("/api/feed", user.id))).json()) as { items: { subject: string; account: string }[] }).items;
    expect(items).toHaveLength(4);
    expect(new Set(items.map((i) => i.account))).toEqual(new Set(["me@example.com", "work@company.com"]));
    for (const i of items) expect(i.subject).toContain(`To ${i.account}`);
  });

  it("rejects importing another user's account", async () => {
    const { user } = await setup();
    const stranger = await createUser(db, "stranger@example.com");
    const res = await backfill(await post("/api/sync/backfill", user.id, { accountId: stranger.account.id }));
    expect(res.status).toBe(404);
  });

  it("replies from the address the email was sent to", async () => {
    const { user, boxes } = await setup();
    await importAll(user.id);
    drafter.current = { model: "t", promptVersion: "t", draft: vi.fn(async () => "Sure.") };
    const items = ((await (await feed(await req("/api/feed", user.id))).json()) as { items: { id: string; account: string }[] }).items;
    const workThread = items.find((i) => i.account === "work@company.com")!;

    const draft = (await (await postDraft(await post("/api/drafts", user.id, { threadId: workThread.id, points: "yes" }))).json()) as { id: string };
    expect(drafter.current.draft).toHaveBeenCalledWith(expect.objectContaining({ userEmail: "work@company.com" }), expect.anything());
    const sent = await postSend(await post(`/api/drafts/${draft.id}/send`, user.id, { text: "Sure." }), ctx(draft.id));
    expect(sent.status).toBe(200);
    expect(boxes["work@company.com"].sent).toHaveLength(1);
    expect(boxes["work@company.com"].sent[0].decoded).toMatch(/^From: .*work@company\.com/m);
    expect(boxes["me@example.com"].sent).toHaveLength(0);
  });

  it("a Gmail push for the second address syncs that account", async () => {
    const { work, boxes } = await setup();
    await db.update(accounts).set({ historyId: "500" }).where(eq(accounts.id, work.id));
    const result = await handlePush(db, "work@company.com", (a) => gmailForAccount(a));
    expect(result.synced).toBe(true);
    expect(boxes["work@company.com"].requests.some((r) => r.url.includes("/history"))).toBe(true);
    expect(work.email).toBe("work@company.com");
  });

  it("DELETE /api/accounts/:id disconnects one account and its mail, never the last one", async () => {
    const { user, primary, work, boxes } = await setup();
    await importAll(user.id);

    const res = await disconnect(await req(`/api/accounts/${primary.id}`, user.id, { method: "DELETE" }), ctx(primary.id));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ disconnected: true, googleRevoked: true });
    expect(boxes["me@example.com"].revoked).toEqual(["refresh-me@example.com"]);
    expect(boxes["me@example.com"].state.stopped).toBe(true);
    expect(await db.select().from(threads).where(eq(threads.accountId, primary.id))).toHaveLength(0);
    expect(await db.select().from(threads).where(eq(threads.accountId, work.id))).toHaveLength(2);
    // The user's address moves to the account that is left.
    const [u] = await db.select().from(users).where(eq(users.id, user.id));
    expect(u.email).toBe("work@company.com");

    const last = await disconnect(await req(`/api/accounts/${work.id}`, user.id, { method: "DELETE" }), ctx(work.id));
    expect(last.status).toBe(409);
    expect(await last.json()).toEqual({ error: "last_account" });
  });

  it("cannot disconnect someone else's account", async () => {
    const { user } = await setup();
    const stranger = await createUser(db, "stranger@example.com");
    const res = await disconnect(await req(`/api/accounts/${stranger.account.id}`, user.id, { method: "DELETE" }), ctx(stranger.account.id));
    expect(res.status).toBe(404);
    expect(await db.select().from(accounts).where(eq(accounts.id, stranger.account.id))).toHaveLength(1);
  });
});
