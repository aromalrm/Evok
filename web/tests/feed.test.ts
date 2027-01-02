import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import { eq } from "drizzle-orm";
import { actions, threads } from "@/db/schema";
import { getFeed, getLaterList } from "@/server/feed";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeMessage } from "./helpers/gmail";

async function seed(db: Db, accountId: string, id: string, hour: number, labels = ["INBOX", "UNREAD"]) {
  const t = parseThread({
    id,
    messages: [fakeMessage({ id: `${accountId}-${id}`, threadId: id, subject: `S ${id}`, labels, at: new Date(Date.UTC(2026, 11, 1, hour)) })],
  });
  await upsertThread(db, accountId, t!);
}

describe("feed", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("lists inbox threads newest first with sender details", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    await seed(db, account.id, "old", 1);
    await seed(db, account.id, "new", 5);
    await seed(db, account.id, "archived", 9, ["CATEGORY_UPDATES"]);
    const page = await getFeed(db, user.id, null);
    expect(page.items.map((i) => i.subject)).toEqual(["S new", "S old"]);
    expect(page.items[0]).toMatchObject({ from: { name: "Ada Lovelace", email: "ada@example.com" }, unread: true, messageCount: 1 });
    expect(page.nextCursor).toBeNull();
  });

  it("paginates with a cursor without repeats or gaps", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    for (let h = 0; h < 7; h++) await seed(db, account.id, `t${h}`, h);
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await getFeed(db, user.id, cursor, 3);
      seen.push(...page.items.map((i) => i.subject!));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(["S t6", "S t5", "S t4", "S t3", "S t2", "S t1", "S t0"]);
  });

  it("never returns another user's mail", async () => {
    const a = await createUser(db, "a@example.com");
    const b = await createUser(db, "b@example.com");
    await seed(db, a.account.id, "a-thread", 1);
    await seed(db, b.account.id, "b-thread", 2);
    expect((await getFeed(db, a.user.id, null)).items.map((i) => i.subject)).toEqual(["S a-thread"]);
    expect((await getFeed(db, b.user.id, null)).items.map((i) => i.subject)).toEqual(["S b-thread"]);
  });

  it("ignores a malformed cursor", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    await seed(db, account.id, "x", 1);
    expect((await getFeed(db, user.id, "garbage")).items).toHaveLength(1);
  });

  it("marks Later threads whose newest message is the user's (awaiting a reply)", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    const make = (id: string, lastSent: boolean) =>
      parseThread({
        id,
        messages: [
          fakeMessage({ id: `${id}-1`, threadId: id, labels: ["INBOX"], at: new Date(Date.UTC(2026, 11, 1, 9)) }),
          fakeMessage({
            id: `${id}-2`,
            threadId: id,
            from: lastSent ? "me@example.com" : '"Ada Lovelace" <ada@example.com>',
            labels: lastSent ? ["SENT"] : ["INBOX"],
            at: new Date(Date.UTC(2026, 11, 2, 9)),
          }),
        ],
      })!;
    await upsertThread(db, account.id, make("waiting", true));
    await upsertThread(db, account.id, make("theirs", false));
    await db.update(threads).set({ state: "later", snoozeUntil: new Date("2026-12-20T09:00:00Z") });
    const [waiting, theirs] = await db.select({ id: threads.id, g: threads.gmailThreadId }).from(threads).orderBy(threads.gmailThreadId).then((r) => (r[0].g === "waiting" ? r : [r[1], r[0]]));
    // D123: the one moved to To-do most recently comes first, with when it was moved.
    await db.insert(actions).values([
      { threadId: waiting.id, type: "later", clientActionId: "a1", status: "applied", createdAt: new Date("2026-12-10T09:00:00Z") },
      { threadId: theirs.id, type: "later", clientActionId: "a2", status: "applied", createdAt: new Date("2026-12-11T09:00:00Z") },
    ]);
    const items = await getLaterList(db, user.id);
    expect(items).toHaveLength(2);
    expect(items.map((i) => i.id)).toEqual([theirs.id, waiting.id]);
    expect(items[0].addedAt).toBe("2026-12-11T09:00:00.000Z");
    expect(items.filter((i) => i.lastFromYou)).toHaveLength(1);
    // The waiting thread still shows the other person as its sender.
    expect(items.every((i) => i.from.email === "ada@example.com")).toBe(true);
    // Inbox feed items carry the field too.
    await db.update(threads).set({ state: "inbox" }).where(eq(threads.state, "later"));
    const page = await getFeed(db, user.id, null);
    expect(page.items.map((i) => i.lastFromYou).sort()).toEqual([false, true]);
  });
});
