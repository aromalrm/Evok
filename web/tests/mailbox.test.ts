import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import { messages, threads } from "@/db/schema";
import { parseRecipients } from "@/server/compose";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { createTestDb } from "./helpers/db";
import { addAccount, createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));

const { GET: getMailbox } = await import("@/app/api/mailbox/route");
const { GET: getMailThread } = await import("@/app/api/mailbox/thread/route");
const { POST: compose } = await import("@/app/api/compose/route");

const BASE = "http://localhost:3000";
async function req(path: string, userId: string | null, init: RequestInit = {}) {
  const headers: Record<string, string> = { ...(init.headers as Record<string, string>) };
  if (userId) headers.cookie = `${SESSION_COOKIE}=${await createSessionToken(userId)}`;
  return new NextRequest(`${BASE}${path}`, { ...init, headers } as ConstructorParameters<typeof NextRequest>[1]);
}
const send = async (userId: string | null, body: unknown) =>
  compose(await req("/api/compose", userId, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }));

const day = (d: number) => new Date(Date.UTC(2026, 11, d, 10));
const mail = () => [
  { id: "a1", messages: [fakeMessage({ id: "m1", threadId: "a1", subject: "Inbox note", text: "Hello there, full text.", labels: ["INBOX", "UNREAD"], at: day(10) })] },
  {
    id: "b2",
    messages: [
      fakeMessage({ id: "m2", threadId: "b2", subject: "Starred plan", text: "First message", labels: ["STARRED"], at: day(8) }),
      fakeMessage({ id: "m3", threadId: "b2", from: "me@example.com", to: "Ada <ada@example.com>", subject: "Re: Starred plan", text: "My answer", labels: ["SENT"], at: day(9) }),
    ],
  },
  {
    id: "f6",
    messages: [
      fakeMessage({ id: "m7", threadId: "f6", from: "me@example.com", to: "Lin <lin@example.com>", subject: "Quote", text: "Can you quote?", labels: ["SENT"], at: new Date(Date.UTC(2026, 11, 4, 9)) }),
      fakeMessage({ id: "m8", threadId: "f6", from: "Lin <lin@example.com>", to: "me@example.com", subject: "Re: Quote", text: "Here it is", labels: ["INBOX"], at: new Date(Date.UTC(2026, 11, 4, 11)) }),
      fakeMessage({ id: "m9", threadId: "f6", from: "me@example.com", to: "Lin <lin@example.com>", subject: "Re: Quote", text: "half-written reply", labels: ["DRAFT"], at: new Date(Date.UTC(2026, 11, 4, 12)) }),
    ],
  },
  { id: "c3", messages: [fakeMessage({ id: "m4", threadId: "c3", subject: "Win a prize", text: "spam", labels: ["SPAM"], at: day(7) })] },
  { id: "d4", messages: [fakeMessage({ id: "m5", threadId: "d4", from: "me@example.com", to: "bob@example.com", subject: "Unsent idea", text: "draft body", labels: ["DRAFT"], at: day(6) })] },
  {
    id: "e5",
    messages: [fakeMessage({ id: "m6", threadId: "e5", subject: "Newsletter", html: '<p onclick="x()">Big <b>news</b></p><script>alert(1)</script>', labels: ["TRASH"], at: day(5) })],
  },
];

let google: ReturnType<typeof fakeGoogle>;
beforeEach(async () => {
  db = await createTestDb();
  google = fakeGoogle(mail(), { pageSize: 50 });
  vi.stubGlobal("fetch", google.fetch);
});
afterEach(() => vi.unstubAllGlobals());

const box = async (userId: string, name: string, extra = "") => getMailbox(await req(`/api/mailbox?box=${name}${extra}`, userId));
const ids = async (res: Response) => ((await res.json()) as { items: { id: string }[] }).items.map((i) => i.id);

describe("GET /api/mailbox", () => {
  it("needs a session and a known folder", async () => {
    const { user } = await createUser(db, "me@example.com");
    expect((await getMailbox(await req("/api/mailbox?box=all", null))).status).toBe(401);
    expect((await box(user.id, "inbox2")).status).toBe(400);
    expect((await box(user.id, "__proto__")).status).toBe(400);
    expect((await box(user.id, "all", "&cursor=../../x")).status).toBe(400);
  });

  it("All Mail leaves out spam and trash; each folder lists its own threads", async () => {
    const { user } = await createUser(db, "me@example.com");
    expect((await ids(await box(user.id, "all"))).sort()).toEqual(["a1", "b2", "d4", "f6"]);
    expect(await ids(await box(user.id, "starred"))).toEqual(["b2"]);
    expect((await ids(await box(user.id, "sent"))).sort()).toEqual(["b2", "f6"]);
    expect((await ids(await box(user.id, "drafts"))).sort()).toEqual(["d4", "f6"]);
    expect(await ids(await box(user.id, "spam"))).toEqual(["c3"]);
    expect(await ids(await box(user.id, "trash"))).toEqual(["e5"]);
  });

  it("returns headers and previews only, never bodies, and stores nothing", async () => {
    const { user } = await createUser(db, "me@example.com");
    const body = (await (await box(user.id, "starred")).json()) as { items: Record<string, unknown>[]; nextCursor: string | null };
    expect(body.nextCursor).toBeNull();
    expect(body.items[0]).toEqual({
      id: "b2",
      subject: "Starred plan",
      from: { name: "Ada Lovelace", email: "ada@example.com" },
      preview: "My answer",
      lastMessageAt: day(9).toISOString(),
      messageCount: 2,
      unread: false,
      starred: true,
    });
    // Sent shows who it went to.
    const sent = (await (await box(user.id, "drafts")).json()) as { items: { id: string; from: unknown }[] };
    expect(sent.items.find((i) => i.id === "d4")?.from).toEqual({ name: null, email: "bob@example.com" });
    expect(google.requests.filter((r) => r.url.includes("/threads/")).every((r) => r.url.includes("format=metadata"))).toBe(true);
    expect(await db.select().from(threads)).toEqual([]);
    expect(await db.select().from(messages)).toEqual([]);
    expect(google.requests.every((r) => r.method === "GET" || r.url.includes("/token"))).toBe(true);
  });

  it("in Sent, a thread shows whom the user wrote to, even after a reply came back", async () => {
    const { user } = await createUser(db, "me@example.com");
    const body = (await (await box(user.id, "sent")).json()) as { items: { id: string; from: { email: string | null } }[] };
    expect(body.items.find((i) => i.id === "f6")?.from.email).toBe("lin@example.com");
  });

  it("pages with Gmail's cursor", async () => {
    google = fakeGoogle(mail(), { pageSize: 2 });
    vi.stubGlobal("fetch", google.fetch);
    const { user } = await createUser(db, "me@example.com");
    const first = (await (await box(user.id, "all")).json()) as { items: { id: string }[]; nextCursor: string };
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).toBeTruthy();
    const second = (await (await box(user.id, "all", `&cursor=${first.nextCursor}`)).json()) as { items: { id: string }[]; nextCursor: string | null };
    expect(second.items.map((i) => i.id).sort()).toEqual(["d4", "f6"]);
    expect(second.nextCursor).toBeNull();
  });

  it("reads another of the user's accounts only when it is theirs", async () => {
    const { user } = await createUser(db, "me@example.com");
    const work = await addAccount(db, user.id, "work@example.com");
    const other = await createUser(db, "other@example.com");
    expect((await box(user.id, "all", `&account=${work.id}`)).status).toBe(200);
    expect((await box(user.id, "all", `&account=${other.account.id}`)).status).toBe(404);
    expect((await box(user.id, "all", "&account=not-a-uuid")).status).toBe(404);
  });
});

describe("GET /api/mailbox/thread", () => {
  it("shows every message in full, as sent, with HTML sanitised", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await getMailThread(await req("/api/mailbox/thread?id=b2", user.id));
    expect(res.status).toBe(200);
    const t = (await res.json()) as { subject: string; messages: { text: string; isSentByUser: boolean; to: string }[] };
    expect(t.subject).toBe("Starred plan");
    expect(t.messages.map((m) => [m.text, m.isSentByUser])).toEqual([["First message", false], ["My answer", true]]);

    const trash = (await (await getMailThread(await req("/api/mailbox/thread?id=e5", user.id))).json()) as { messages: { html: string }[] };
    expect(trash.messages[0].html).toContain("<b>news</b>");
    expect(trash.messages[0].html).not.toMatch(/script|onclick/);
  });

  it("leaves unsent drafts out of a conversation, except in Drafts", async () => {
    const { user } = await createUser(db, "me@example.com");
    const texts = async (extra: string) =>
      ((await (await getMailThread(await req(`/api/mailbox/thread?id=f6${extra}`, user.id))).json()) as { messages: { text: string }[] }).messages.map((m) => m.text);
    expect(await texts("")).toEqual(["Can you quote?", "Here it is"]);
    expect(await texts("&box=sent")).toEqual(["Can you quote?", "Here it is"]);
    expect(await texts("&box=drafts")).toEqual(["Can you quote?", "Here it is", "half-written reply"]);
    expect((await getMailThread(await req("/api/mailbox/thread?id=f6&box=nope", user.id))).status).toBe(400);
  });

  it("refuses ids that are not Gmail ids, and unknown threads", async () => {
    const { user } = await createUser(db, "me@example.com");
    expect((await getMailThread(await req("/api/mailbox/thread?id=../profile", user.id))).status).toBe(404);
    expect((await getMailThread(await req("/api/mailbox/thread", user.id))).status).toBe(404);
    expect((await getMailThread(await req("/api/mailbox/thread?id=ffff", user.id))).status).toBe(500); // Gmail's own 404
    expect((await getMailThread(await req("/api/mailbox/thread?id=b2", null))).status).toBe(401);
  });
});

describe("POST /api/compose", () => {
  it("sends one new email, exactly as written, from the primary account", async () => {
    const { user } = await createUser(db, "me@example.com");
    const res = await send(user.id, { to: "Ada <ada@example.com>, bob@example.com", cc: "carol@example.com; ada@example.com", subject: "Plans", body: "Hi both,\nSee you Friday." });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: true, from: "me@example.com" });
    expect(google.sent).toHaveLength(1);
    const d = google.sent[0].decoded;
    expect(google.sent[0].threadId).toBeUndefined();
    expect(d).toContain("From: me@example.com\r\n");
    expect(d).toContain("To: ada@example.com, bob@example.com\r\n");
    expect(d).toContain("Cc: carol@example.com\r\n"); // ada is already in To
    expect(d).toContain("Subject: Plans\r\n");
    expect(Buffer.from(d.split("\r\n\r\n")[1].replace(/\r\n/g, ""), "base64").toString("utf8")).toBe("Hi both,\r\nSee you Friday.");
  });

  it("sends from another account only if it is the user's", async () => {
    const { user } = await createUser(db, "me@example.com");
    const work = await addAccount(db, user.id, "work@example.com");
    const other = await createUser(db, "other@example.com");
    expect(await (await send(user.id, { to: "a@b.co", subject: "x", accountId: work.id })).json()).toEqual({ sent: true, from: "work@example.com" });
    expect((await send(user.id, { to: "a@b.co", subject: "x", accountId: other.account.id })).status).toBe(404);
    expect(google.sent).toHaveLength(1);
  });

  it("refuses bad input and header injection, and sends nothing", async () => {
    const { user } = await createUser(db, "me@example.com");
    const bad = [
      [{ subject: "x", body: "y" }, "invalid_to"],
      [{ to: "not an address", subject: "x" }, "invalid_to"],
      [{ to: "a@b.co\r\nBcc: evil@x.com", subject: "x" }, "invalid_to"],
      [{ to: "a@b.co", cc: "nope", subject: "x" }, "invalid_cc"],
      [{ to: "a@b.co" }, "empty_message"],
      [{ to: "a@b.co", subject: 5 }, "invalid_subject"],
      [{ to: "a@b.co", subject: "x".repeat(301) }, "invalid_subject"],
      [{ to: "a@b.co", body: "x".repeat(50_001) }, "invalid_body_text"],
      [{ to: Array.from({ length: 21 }, (_, i) => `p${i}@b.co`).join(",") , subject: "x" }, "too_many_recipients"],
    ] as const;
    for (const [body, code] of bad) {
      const res = await send(user.id, body);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: code });
    }
    expect((await send(null, { to: "a@b.co", subject: "x" })).status).toBe(401);
    expect(google.sent).toEqual([]);
  });

  it("keeps line breaks in the subject out of the headers", async () => {
    const { user } = await createUser(db, "me@example.com");
    expect((await send(user.id, { to: "a@b.co", subject: "Hi\r\nBcc: evil@x.com", body: "x" })).status).toBe(200);
    expect(google.sent[0].decoded).not.toMatch(/\r\nBcc:/);
  });

  it("parseRecipients accepts names and drops duplicates", () => {
    expect(parseRecipients('"Ada L" <Ada@Example.com>, ada@example.com;\nbob@x.io', "to")).toEqual(["ada@example.com", "bob@x.io"]);
    expect(parseRecipients("", "to")).toEqual([]);
    // A comma inside a quoted name is part of the name, as Gmail copies contacts.
    expect(parseRecipients('"Lee, Marcus" <marcus@example.com>, "O\'Neil; Ann" <ann@example.com>', "to")).toEqual(["marcus@example.com", "ann@example.com"]);
    expect(() => parseRecipients('"Lee, Marcus <marcus@example.com>', "to")).toThrow();
  });
});
