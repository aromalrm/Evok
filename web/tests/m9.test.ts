import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { threads } from "@/db/schema";
import type { GmailThread } from "@/server/google/gmail";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { isPrivateAddress, isSafeUnsubscribeUrl, methodOf, parseUnsubscribe, setResolverForTesting } from "@/server/unsubscribe";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

const route = await import("@/app/api/threads/[id]/unsubscribe/route");

const BASE = "http://localhost:3000";
async function req(path: string, userId: string, method = "GET") {
  return new NextRequest(`${BASE}${path}`, { method, headers: { cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` } });
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(async () => {
  setResolverForTesting(async () => ["93.184.216.34"]);
  db = await createTestDb();
});
afterEach(() => {
  vi.unstubAllGlobals();
  setResolverForTesting(null);
});

describe("parseUnsubscribe", () => {
  it("prefers RFC 8058 one-click, and keeps the mailto", () => {
    const o = parseUnsubscribe("<mailto:leave@news.example.com?subject=stop>, <https://news.example.com/u/abc>", "List-Unsubscribe=One-Click");
    expect(o.oneClick?.href).toBe("https://news.example.com/u/abc");
    expect(o.mailto).toEqual({ to: "leave@news.example.com", subject: "stop", body: "Unsubscribe" });
    expect(methodOf(o)).toBe("one_click");
  });

  it("without the Post header an https URL is only a link; mailto wins", () => {
    const o = parseUnsubscribe("<https://news.example.com/u>, <mailto:leave@news.example.com>", null);
    expect(o.oneClick).toBeNull();
    expect(o.link?.href).toBe("https://news.example.com/u");
    expect(methodOf(o)).toBe("mailto");
    expect(methodOf(parseUnsubscribe("<https://news.example.com/u>", null))).toBe("link");
  });

  it("ignores http, private hosts, IPs, credentials and junk", () => {
    for (const h of [
      "<http://news.example.com/u>",
      "<https://localhost/u>",
      "<https://127.0.0.1/u>",
      "<https://[::1]/u>",
      "<https://10.0.0.5/u>",
      "<https://user:pw@news.example.com/u>",
      "<https://news.example.com:8443/u>",
      "<https://printer.local/u>",
      "<javascript:alert(1)>",
      "<mailto:not-an-address>",
      "no brackets https://news.example.com/u",
    ]) {
      expect(methodOf(parseUnsubscribe(h, "List-Unsubscribe=One-Click")), h).toBeNull();
    }
    expect(methodOf(parseUnsubscribe(null, null))).toBeNull();
  });

  it("isSafeUnsubscribeUrl accepts a normal public https URL", () => {
    expect(isSafeUnsubscribeUrl(new URL("https://email.shop.example.co.uk/unsub?u=1"))).toBe(true);
    expect(isSafeUnsubscribeUrl(new URL("https://internal/unsub"))).toBe(false);
  });
});

describe("/api/threads/:id/unsubscribe (M9)", () => {
  /** One newsletter thread in a fake mailbox, plus a fake sender website. */
  async function setup(headers: { name: string; value: string }[], siteStatus = 200) {
    const { user, account } = await createUser(db, "me@example.com");
    const thread: GmailThread = {
      id: "g1",
      messages: [fakeMessage({ id: "n1", threadId: "g1", from: "Weekly <news@news.example.com>", subject: "This week", text: "hi", headers })],
    };
    await upsertThread(db, account.id, parseThread(thread)!);
    const [row] = await db.select().from(threads).where(eq(threads.gmailThreadId, "g1"));
    const google = fakeGoogle([thread]);
    const site: { method: string; url: string; body: string; contentType: string | null }[] = [];
    vi.stubGlobal("fetch", (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (url.host === "news.example.com") {
        site.push({ method: init?.method ?? "GET", url: url.href, body: String(init?.body), contentType: new Headers(init?.headers).get("content-type") });
        return new Response("ok", { status: siteStatus });
      }
      return google.fetch(input, init);
    }) as typeof fetch);
    return { user, threadId: row.id, google, site };
  }

  const ONE_CLICK = [
    { name: "List-Unsubscribe", value: "<https://news.example.com/u/abc>, <mailto:leave@news.example.com?subject=stop>" },
    { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
  ];

  it("GET reports the method without unsubscribing", async () => {
    const { user, threadId, site } = await setup(ONE_CLICK);
    const res = await route.GET(await req(`/api/threads/${threadId}/unsubscribe`, user.id), ctx(threadId));
    expect(await res.json()).toEqual({ method: "one_click" });
    expect(site).toHaveLength(0);
  });

  it("POST one-click posts RFC 8058's body to the sender and sends no email", async () => {
    const { user, threadId, site, google } = await setup(ONE_CLICK);
    const res = await route.POST(await req(`/api/threads/${threadId}/unsubscribe`, user.id, "POST"), ctx(threadId));
    expect(await res.json()).toEqual({ method: "one_click", done: true });
    expect(site).toEqual([{ method: "POST", url: "https://news.example.com/u/abc", body: "List-Unsubscribe=One-Click", contentType: "application/x-www-form-urlencoded" }]);
    expect(google.sent).toHaveLength(0);
    // The thread itself is untouched: the app marks it done through the undoable action queue.
    expect(google.requests.some((r) => r.url.includes("/modify"))).toBe(false);
  });

  it("never POSTs to a sender whose name points at a private address; uses the mailto instead", async () => {
    for (const internal of [["10.0.0.5"], ["169.254.169.254"], ["93.184.216.34", "127.0.0.1"], ["::1"], ["::ffff:192.168.1.1"], []]) {
      db = await createTestDb();
      setResolverForTesting(async () => internal);
      const { user, threadId, site, google } = await setup(ONE_CLICK);
      const res = await route.POST(await req(`/api/threads/${threadId}/unsubscribe`, user.id, "POST"), ctx(threadId));
      expect(await res.json()).toEqual({ method: "mailto", done: true });
      expect(site).toHaveLength(0);
      expect(google.sent).toHaveLength(1);
    }
  });

  it("isPrivateAddress knows the private, loopback, link-local and reserved ranges", () => {
    for (const a of ["0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.0.1", "192.0.0.8", "198.18.0.1", "224.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "not-an-ip"]) {
      expect(isPrivateAddress(a), a).toBe(true);
    }
    for (const a of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8"]) {
      expect(isPrivateAddress(a), a).toBe(false);
    }
  });

  it("falls back to the mailto, sent from the account's address, when one-click fails", async () => {
    const { user, threadId, google } = await setup(ONE_CLICK, 500);
    const res = await route.POST(await req(`/api/threads/${threadId}/unsubscribe`, user.id, "POST"), ctx(threadId));
    expect(await res.json()).toEqual({ method: "mailto", done: true });
    expect(google.sent).toHaveLength(1);
    expect(google.sent[0].decoded).toMatch(/^From: me@example\.com/m);
    expect(google.sent[0].decoded).toMatch(/^To: leave@news\.example\.com/m);
    expect(google.sent[0].decoded).toMatch(/^Subject: stop/m);
  });

  it("a link-only header comes back for the app to open", async () => {
    const { user, threadId, site } = await setup([{ name: "List-Unsubscribe", value: "<https://news.example.com/manage>" }]);
    const get = await route.GET(await req(`/api/threads/${threadId}/unsubscribe`, user.id), ctx(threadId));
    expect(await get.json()).toEqual({ method: "link", url: "https://news.example.com/manage" });
    const res = await route.POST(await req(`/api/threads/${threadId}/unsubscribe`, user.id, "POST"), ctx(threadId));
    expect(await res.json()).toEqual({ method: "link", done: false, url: "https://news.example.com/manage" });
    expect(site).toHaveLength(0);
  });

  it("422 when the email has no unsubscribe header", async () => {
    const { user, threadId } = await setup([]);
    expect(await (await route.GET(await req(`/api/threads/${threadId}/unsubscribe`, user.id), ctx(threadId))).json()).toEqual({ method: null });
    const res = await route.POST(await req(`/api/threads/${threadId}/unsubscribe`, user.id, "POST"), ctx(threadId));
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "no_unsubscribe" });
  });

  it("404 for another user's thread or a bad id, and 401 when signed out", async () => {
    const { threadId, site } = await setup(ONE_CLICK);
    const { user: other } = await createUser(db, "other@example.com");
    expect((await route.POST(await req(`/api/threads/${threadId}/unsubscribe`, other.id, "POST"), ctx(threadId))).status).toBe(404);
    expect((await route.GET(await req(`/api/threads/nope/unsubscribe`, other.id), ctx("nope"))).status).toBe(404);
    expect((await route.POST(new NextRequest(`${BASE}/api/threads/${threadId}/unsubscribe`, { method: "POST" }), ctx(threadId))).status).toBe(401);
    expect(site).toHaveLength(0);
  });
});

const batch = await import("@/app/api/unsubscribe/route");
describe("POST /api/unsubscribe (D68: many threads at once)", () => {
  const post = async (userId: string, body: unknown) =>
    batch.POST(new NextRequest(`${BASE}/api/unsubscribe`, { method: "POST", body: JSON.stringify(body), headers: { cookie: `${SESSION_COOKIE}=${await createSessionToken(userId)}` } }));

  it("answers every thread in one request, and only for the user's own threads", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    const { account: otherAccount } = await createUser(db, "other@example.com");
    const mk = (id: string, headers: { name: string; value: string }[]): GmailThread => ({
      id,
      messages: [fakeMessage({ id: `m-${id}`, threadId: id, from: "News <news@news.example.com>", subject: "Hi", text: "hi", headers })],
    });
    const oneClick = mk("g1", [
      { name: "List-Unsubscribe", value: "<https://news.example.com/u/abc>" },
      { name: "List-Unsubscribe-Post", value: "List-Unsubscribe=One-Click" },
    ]);
    const link = mk("g2", [{ name: "List-Unsubscribe", value: "<https://news.example.com/page>" }]);
    const none = mk("g3", []);
    const theirs = mk("g4", [{ name: "List-Unsubscribe", value: "<mailto:leave@news.example.com>" }]);
    for (const t of [oneClick, link, none]) await upsertThread(db, account.id, parseThread(t)!);
    await upsertThread(db, otherAccount.id, parseThread(theirs)!);
    const ids = Object.fromEntries((await db.select().from(threads)).map((r) => [r.gmailThreadId, r.id]));
    const google = fakeGoogle([oneClick, link, none, theirs]);
    vi.stubGlobal("fetch", google.fetch);

    const res = await post(user.id, { threadIds: [ids.g1, ids.g2, ids.g3, ids.g4, "not-a-uuid", ids.g1] });
    expect(res.status).toBe(200);
    const { results } = await res.json();
    expect(results[ids.g1]).toEqual({ method: "one_click" });
    expect(results[ids.g2]).toEqual({ method: "link", url: "https://news.example.com/page" });
    expect(results[ids.g3]).toEqual({ method: null });
    expect(results[ids.g4]).toEqual({ method: null });
    expect(results["not-a-uuid"]).toEqual({ method: null });
  });

  it("400 for a bad body, 401 without a session", async () => {
    const { user } = await createUser(db, "me@example.com");
    for (const body of [{}, { threadIds: [] }, { threadIds: "x" }, { threadIds: [1] }, { threadIds: Array.from({ length: 31 }, (_, i) => `t${i}`) }]) {
      expect((await post(user.id, body)).status).toBe(400);
    }
    expect((await batch.POST(new NextRequest(`${BASE}/api/unsubscribe`, { method: "POST", body: "{}" }))).status).toBe(401);
  });
});
