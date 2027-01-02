import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import { clearLabelCache } from "@/server/actions";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { messages, threads } from "@/db/schema";
import { eq } from "drizzle-orm";
import { encrypt } from "@/server/crypto";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
// D70: opening a thread reads it fresh from Gmail. A fake Gmail: by default it fails, so the
// saved copy is shown; a test can hand it a thread.
const live = vi.hoisted(() => ({ thread: null as unknown }));
vi.mock("@/server/accounts", async (orig) => {
  const real = await orig<typeof import("@/server/accounts")>();
  return {
    ...real,
    gmailForAccount: (...args: Parameters<typeof real.gmailForAccount>) =>
      Object.assign(real.gmailForAccount(...args), { getThread: async () => (live.thread ? live.thread : Promise.reject(new Error("offline"))) }),
  };
});

const { POST: postAction } = await import("@/app/api/actions/route");
const { GET: getThread } = await import("@/app/api/threads/[id]/route");
const { GET: getLater } = await import("@/app/api/later/route");
const { GET: getFeed } = await import("@/app/api/feed/route");

const BASE = "http://localhost:3000";
const TOMORROW = new Date(Date.now() + 86_400_000).toISOString();

async function req(path: string, userId: string | null, init: RequestInit = {}) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (userId) headers.cookie = `${SESSION_COOKIE}=${await createSessionToken(userId)}`;
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (userId: string | null, body: unknown) =>
  req("/api/actions", userId, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });

const mail = () => [
  {
    id: "g1",
    messages: [
      fakeMessage({
        id: "m1",
        threadId: "g1",
        subject: "Contract",
        text: "Please sign by Friday.\n> quoted",
        html: '<p onclick="x()">Please <b>sign</b></p><script>alert(1)</script><img src="https://tracker.example/p.gif">',
      }),
    ],
  },
];

let google: ReturnType<typeof fakeGoogle>;
async function setup(email = "me@example.com") {
  const { user, account } = await createUser(db, email);
  const m = mail();
  google = fakeGoogle(m);
  vi.stubGlobal("fetch", google.fetch);
  const threadId = await upsertThread(db, account.id, parseThread(m[0])!);
  return { user, account, threadId, m };
}

beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});
afterEach(() => vi.unstubAllGlobals());

describe("POST /api/actions", () => {
  it("401 without a session", async () => {
    expect((await postAction(await post(null, {}))).status).toBe(401);
  });

  it("400 for an invalid body", async () => {
    const { user } = await setup();
    const res = await postAction(await req("/api/actions", user.id, { method: "POST", body: "not json" }));
    expect(res.status).toBe(400);
    expect((await postAction(await post(user.id, { type: "archive" }))).status).toBe(400);
  });

  it("done → archived in Gmail, gone from the feed", async () => {
    const { user, threadId, m } = await setup();
    const res = await postAction(await post(user.id, { clientActionId: "client-0001", threadId, type: "done" }));
    expect(res.status).toBe(200);
    expect((await res.json()).thread.state).toBe("done");
    expect(m[0].messages[0].labelIds).not.toContain("INBOX");
    const feed = await (await getFeed(await req("/api/feed", user.id))).json();
    expect(feed.items).toEqual([]);
  });

  it("filters the feed by label and refuses an unknown one (D126)", async () => {
    const { user } = await setup();
    const fyi = await (await getFeed(await req("/api/feed?category=fyi", user.id))).json();
    expect(fyi.items).toHaveLength(1);
    const promo = await (await getFeed(await req("/api/feed?category=promo", user.id))).json();
    expect(promo.items).toEqual([]);
    expect((await getFeed(await req("/api/feed?category=spam", user.id))).status).toBe(400);
  });

  it("later with no date → in /api/later with no return time (D59)", async () => {
    const { user, threadId } = await setup();
    const res = await postAction(await post(user.id, { clientActionId: "client-0020", threadId, type: "later" }));
    expect(res.status).toBe(200);
    const later = await (await getLater(await req("/api/later", user.id))).json();
    expect(later.items).toHaveLength(1);
    expect(later.items[0].snoozeUntil).toBeNull();
    const feed = await (await getFeed(await req("/api/feed", user.id))).json();
    expect(feed.items).toEqual([]);
  });

  it("later → appears in /api/later with its snooze time; undo brings it back", async () => {
    const { user, threadId } = await setup();
    await postAction(await post(user.id, { clientActionId: "client-0002", threadId, type: "later", snoozeUntil: TOMORROW }));
    const later = await (await getLater(await req("/api/later", user.id))).json();
    expect(later.items).toHaveLength(1);
    expect(later.items[0].snoozeUntil).toBe(TOMORROW);

    await postAction(await post(user.id, { clientActionId: "client-0003", threadId, type: "undo" }));
    expect((await (await getLater(await req("/api/later", user.id))).json()).items).toEqual([]);
    expect((await (await getFeed(await req("/api/feed", user.id))).json()).items).toHaveLength(1);
  });

  it("404 for another user's thread", async () => {
    const { threadId } = await setup("a@example.com");
    const { user: b } = await createUser(db, "b@example.com");
    const res = await postAction(await post(b.id, { clientActionId: "client-0004", threadId, type: "done" }));
    expect(res.status).toBe(404);
  });
});

describe("GET /api/threads/[id]", () => {
  afterEach(() => {
    live.thread = null;
  });

  it("D70: reads the whole email from Gmail: every part, pictures through Evok, files listed", async () => {
    const { user, threadId } = await setup();
    await db.update(threads).set({ gmailThreadId: "18c0ffee000000aa" }).where(eq(threads.id, threadId));
    const b64 = (x: string) => Buffer.from(x).toString("base64url");
    live.thread = {
      id: "t1",
      messages: [
        {
          id: "18c0ffee00000001",
          threadId: "t1",
          labelIds: ["INBOX"],
          internalDate: String(Date.parse("2026-12-01T10:00:00Z")),
          payload: {
            mimeType: "multipart/mixed",
            headers: [{ name: "From", value: "Ada <ada@example.com>" }, { name: "Subject", value: "Contract" }],
            parts: [
              { partId: "0", mimeType: "text/html", body: { data: b64(`<p>Before</p><img src="cid:sig1"><img src="https://cdn.example.com/a.png">`) } },
              { partId: "1", mimeType: "image/png", filename: "sig.png", headers: [{ name: "Content-ID", value: "<sig1>" }], body: { attachmentId: "x1", size: 900 } },
              { partId: "2", mimeType: "text/html", body: { data: b64("<p>After</p>") } },
              { partId: "3", mimeType: "application/pdf", filename: "invoice.pdf", body: { attachmentId: "x2", size: 52000 } },
              { partId: "4", mimeType: "video/mp4", filename: "big.mp4", body: { attachmentId: "x3", size: 9_000_000 } },
            ],
          },
        },
      ],
    };
    const t = await (await getThread(await req(`/api/threads/${threadId}`, user.id), ctx(threadId))).json();
    const m = t.messages[0];
    expect(m.html).toContain("<p>Before</p>");
    expect(m.html).toContain("<p>After</p>");
    expect(m.html).toMatch(/src="\/api\/attachment\?account=[0-9a-f-]+&amp;message=18c0ffee00000001&amp;part=1"/);
    expect(m.html).toMatch(/src="\/api\/img\?u=https%3A%2F%2Fcdn\.example\.com%2Fa\.png&amp;s=[\w-]{24}"/);
    expect(m.html).not.toContain("https://cdn.example.com");
    expect(m.attachments.map((a: { name: string }) => a.name)).toEqual(["invoice.pdf", "big.mp4"]);
    expect(m.attachments[0].url).toMatch(/^\/api\/attachment\?/);
    expect(m.attachments[1].url).toBeNull();
    expect(m.attachments[1].gmailUrl).toMatch(/^https:\/\/mail\.google\.com\/mail\/\?authuser=/);
    expect(t.saved).toBeUndefined();
  });

  it("returns decrypted messages with sanitised HTML", async () => {
    const { user, threadId } = await setup();
    const res = await getThread(await req(`/api/threads/${threadId}`, user.id), ctx(threadId));
    expect(res.status).toBe(200);
    const t = await res.json();
    expect(t.subject).toBe("Contract");
    expect(t.messages[0].text).toBe("Please sign by Friday.\n> quoted");
    expect(t.messages[0].html).toContain("<b>sign</b>");
    expect(t.messages[0].html).not.toMatch(/script|onclick/);
    // D116: Gmail didn't answer (the fake is offline), so this is the saved copy, and says so.
    expect(t.saved).toBe(true);
  });

  it("D117: says when only the short copy is here, with the thread in Gmail", async () => {
    const { user, threadId } = await setup();
    await db.update(threads).set({ gmailThreadId: "18c0ffee000000bb" }).where(eq(threads.id, threadId));
    // A full copy (as stored for the last 30 days) is not a preview.
    let t = await (await getThread(await req(`/api/threads/${threadId}`, user.id), ctx(threadId))).json();
    expect(t.messages[0].preview).toBeUndefined();
    // Past 30 days only a short text copy stays (D75); Gmail is offline in this test.
    await db.update(messages).set({ bodyTextEnc: encrypt("Short copy https://app.example.com/?utm=1"), bodyHtmlEnc: null }).where(eq(messages.threadId, threadId));
    t = await (await getThread(await req(`/api/threads/${threadId}`, user.id), ctx(threadId))).json();
    expect(t.saved).toBe(true);
    expect(t.messages[0].preview).toBe(true);
    expect(t.messages[0].gmailUrl).toBe("https://mail.google.com/mail/?authuser=me%40example.com#all/18c0ffee000000bb");
  });

  it("404 for another user's thread, unknown ids and junk ids; 401 signed out", async () => {
    const { threadId } = await setup("a@example.com");
    const { user: b } = await createUser(db, "b@example.com");
    expect((await getThread(await req(`/api/threads/${threadId}`, b.id), ctx(threadId))).status).toBe(404);
    const unknown = "11111111-1111-4111-8111-111111111111";
    expect((await getThread(await req(`/api/threads/${unknown}`, b.id), ctx(unknown))).status).toBe(404);
    expect((await getThread(await req("/api/threads/x", b.id), ctx("x' or 1=1"))).status).toBe(404);
    expect((await getThread(await req(`/api/threads/${threadId}`, null), ctx(threadId))).status).toBe(401);
  });
});

describe("feed cards", () => {
  it("include a plain-text preview without quoted replies", async () => {
    const { user } = await setup();
    const feed = await (await getFeed(await req("/api/feed", user.id))).json();
    expect(feed.items[0].preview).toBe("Please sign by Friday.");
  });

  it("show an empty preview rather than failing if a body cannot be decrypted", async () => {
    const { user } = await setup();
    await db.update(messages).set({ bodyTextEnc: "v1.bad.data.x" }).where(eq(messages.gmailMessageId, "m1"));
    const res = await getFeed(await req("/api/feed", user.id));
    expect(res.status).toBe(200);
    expect((await res.json()).items[0].preview).toBe("");
  });

  it("GET /api/later is per user", async () => {
    const { user, threadId } = await setup("a@example.com");
    await postAction(await post(user.id, { clientActionId: "client-0005", threadId, type: "later", snoozeUntil: TOMORROW }));
    const { user: b } = await createUser(db, "b@example.com");
    expect((await (await getLater(await req("/api/later", b.id))).json()).items).toEqual([]);
  });
});

describe("re-sync after triage", () => {
  it("keeps a snoozed thread in Later even though Gmail no longer has INBOX on it", async () => {
    const { user, account, threadId, m } = await setup();
    await postAction(await post(user.id, { clientActionId: "client-0006", threadId, type: "later", snoozeUntil: TOMORROW }));
    await upsertThread(db, account.id, parseThread(m[0])!); // sync sees no INBOX
    expect((await (await getLater(await req("/api/later", user.id))).json()).items).toHaveLength(1);
  });
});

