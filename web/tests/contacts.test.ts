import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { Db } from "@/db";
import { senderStats } from "@/db/schema";
import { applySuggestion, suggestFor } from "@/app/recipients";
import { rankContacts, splitAddresses } from "@/server/contacts";
import { createSessionToken, SESSION_COOKIE } from "@/server/session";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { addAccount, createUser } from "./helpers/fixtures";
import { fakeMessage } from "./helpers/gmail";

let db: Db;
vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => db, getDbPing: () => null }));
const { GET } = await import("@/app/api/contacts/route");

beforeEach(async () => {
  db = await createTestDb();
});

const at = (d: number) => new Date(Date.UTC(2026, 11, d, 10));
const row = (from: string | null, to: string | null, mine: boolean, d = 1, cc: string | null = null) => ({ from, to, cc, isSentByUser: mine, sentAt: at(d) });

describe("rankContacts (D108)", () => {
  it("ranks people you write to and reply to above people who only write to you", () => {
    const list = rankContacts(
      [
        row("me@x.com", "Ada Lovelace <ada@example.com>", true, 3, '"Lee, B" <lee@example.com>'),
        row("Shop <news@shop.com>", "me@x.com", false, 2),
        row("Bob <bob@example.com>", "me@x.com", false, 1),
        row("No Reply <no-reply@bank.com>", "me@x.com", false, 1),
        row("me@x.com", "Me <me@x.com>", true, 1),
      ],
      [{ senderEmail: "bob@example.com", repliedCount: 2 }],
      ["me@x.com"],
    );
    // Bob: replied to twice (3 each) plus one email (1) beats Ada and Lee, written to once (5).
    expect(list.map((c) => c.email)).toEqual(["bob@example.com", "ada@example.com", "lee@example.com", "news@shop.com"]);
    expect(list[1].name).toBe("Ada Lovelace");
    expect(list[2].name).toBe("Lee, B");
  });

  it("splits address lists with commas inside quoted names and skips bad ones", () => {
    expect(splitAddresses('"Lee, B" <lee@x.com>, bad, ann@y.io')).toEqual([
      { name: "Lee, B", email: "lee@x.com" },
      { name: null, email: "ann@y.io" },
    ]);
    expect(splitAddresses(null)).toEqual([]);
  });
});

describe("suggestions in the To field", () => {
  const contacts = [
    { email: "ada@example.com", name: "Ada Lovelace" },
    { email: "bob@example.com", name: null },
    { email: "lin@work.io", name: "Lin Chen" },
  ];
  it("matches the part being typed by address or name word, and skips ones already entered", () => {
    expect(suggestFor("a", contacts).map((c) => c.email)).toEqual(["ada@example.com"]);
    expect(suggestFor("chen", contacts).map((c) => c.email)).toEqual(["lin@work.io"]);
    expect(suggestFor("ada@example.com, l", contacts).map((c) => c.email)).toEqual(["lin@work.io"]);
    expect(suggestFor("ada@example.com, a", contacts)).toEqual([]);
    expect(suggestFor("", contacts)).toEqual([]);
    expect(suggestFor("ada@example.com, ", contacts)).toEqual([]);
  });
  it("puts the pick in place of what was typed", () => {
    expect(applySuggestion("ad", "ada@example.com")).toBe("ada@example.com, ");
    expect(applySuggestion("bob@example.com, li", "lin@work.io")).toBe("bob@example.com, lin@work.io, ");
  });
});

describe("GET /api/contacts", () => {
  it("returns only the user's own contacts across their accounts", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    const work = await addAccount(db, user.id, "work@example.com");
    const other = await createUser(db, "other@example.com");
    await upsertThread(db, account.id, parseThread({ id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1", from: "me@example.com", to: "Ada <ada@example.com>", text: "hi", labels: ["SENT"], at: at(3) })] })!);
    await upsertThread(db, work.id, parseThread({ id: "t2", messages: [fakeMessage({ id: "m2", threadId: "t2", from: "Lin <lin@work.io>", to: "work@example.com", text: "hey", labels: ["INBOX"], at: at(2) })] })!);
    await upsertThread(db, other.account.id, parseThread({ id: "t3", messages: [fakeMessage({ id: "m3", threadId: "t3", from: "Secret <secret@x.com>", to: "other@example.com", text: "s", labels: ["INBOX"], at: at(1) })] })!);
    await db.insert(senderStats).values({ accountId: work.id, senderEmail: "lin@work.io", repliedCount: 1 });

    const cookie = `${SESSION_COOKIE}=${await createSessionToken(user.id)}`;
    const res = await GET(new NextRequest("http://localhost:3000/api/contacts", { headers: { cookie } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("no-store");
    const { contacts } = (await res.json()) as { contacts: { email: string }[] };
    expect(contacts.map((c) => c.email)).toEqual(["ada@example.com", "lin@work.io"]);
    expect((await GET(new NextRequest("http://localhost:3000/api/contacts"))).status).toBe(401);
  });
});
