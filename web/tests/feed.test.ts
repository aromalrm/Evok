import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import { getFeed } from "@/server/feed";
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
});
