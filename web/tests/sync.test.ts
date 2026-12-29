import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, threads, type Account } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { applyAction, clearLabelCache } from "@/server/actions";
import { syncAccount } from "@/server/sync/incremental";
import { handlePush, runTick } from "@/server/sync/jobs";
import { parseThread } from "@/server/sync/parse";
import { restoreDueSnoozes } from "@/server/sync/snooze";
import { upsertThread } from "@/server/sync/store";
import { renewWatches, startWatch } from "@/server/sync/watch";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

let db: Db;
let google: ReturnType<typeof fakeGoogle>;
const gmailFor = (a: Pick<Account, "id" | "refreshTokenEnc" | "userId">) => gmailForAccount(a, google.fetch);
const added = (id: string, threadId: string) => ({ message: { id, threadId } });

async function account(email = "me@example.com", historyId: string | null = "100") {
  const { user, account } = await createUser(db, email);
  await db.update(accounts).set({ historyId, backfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
  const [a] = await db.select().from(accounts).where(eq(accounts.id, account.id));
  return { user, account: a };
}
const getAccount = async (id: string) => (await db.select().from(accounts).where(eq(accounts.id, id)))[0];

beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});

describe("incremental sync (history.list)", () => {
  it("imports a newly arrived thread and advances historyId", async () => {
    const mail = [{ id: "new1", messages: [fakeMessage({ id: "n1", threadId: "new1", subject: "Fresh mail" })] }];
    google = fakeGoogle(mail, { history: [{ historyId: "150", history: [{ id: "120", messagesAdded: [added("n1", "new1")] }] }] });
    const { account: a } = await account();
    const r = await syncAccount(db, a, gmailFor(a));
    expect(r).toMatchObject({ threadsUpdated: 1, threadsDeleted: 0, fullResync: false, historyId: "150" });
    expect((await db.select().from(threads)).map((t) => t.subject)).toEqual(["Fresh mail"]);
    expect((await getAccount(a.id)).historyId).toBe("150");
  });

  it("is safe to run twice on the same event", async () => {
    const mail = [{ id: "new1", messages: [fakeMessage({ id: "n1", threadId: "new1" })] }];
    const page = { historyId: "150", history: [{ id: "120", messagesAdded: [added("n1", "new1")] }] };
    google = fakeGoogle(mail, { history: [page] });
    const { account: a } = await account();
    await syncAccount(db, a, gmailFor(a));
    await syncAccount(db, a, gmailFor(a)); // same stale historyId again
    expect(await db.select().from(threads)).toHaveLength(1);
  });

  it("follows label changes made elsewhere (archived in Gmail → done)", async () => {
    const mail = [{ id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1", labels: ["INBOX"] })] }];
    google = fakeGoogle(mail, { history: [{ historyId: "200", history: [{ id: "180", labelsRemoved: [added("m1", "t1")] }] }] });
    const { account: a } = await account();
    await upsertThread(db, a.id, parseThread(mail[0])!);
    mail[0].messages[0].labelIds = []; // archived on another device
    await syncAccount(db, a, gmailFor(a));
    expect((await db.select().from(threads))[0].state).toBe("done");
  });

  it("removes threads deleted in Gmail", async () => {
    const mail = [{ id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1" })] }];
    google = fakeGoogle([], { history: [{ historyId: "200", history: [{ id: "180", messagesDeleted: [added("m1", "t1")] }] }] });
    const { account: a } = await account();
    await upsertThread(db, a.id, parseThread(mail[0])!);
    const r = await syncAccount(db, a, gmailFor(a));
    expect(r.threadsDeleted).toBe(1);
    expect(await db.select().from(threads)).toHaveLength(0);
  });

  it("reads every history page", async () => {
    const mail = ["a", "b", "c"].map((id) => ({ id, messages: [fakeMessage({ id: `m-${id}`, threadId: id })] }));
    google = fakeGoogle(mail, {
      history: [
        { historyId: "300", history: [{ id: "201", messagesAdded: [added("m-a", "a")] }] },
        { historyId: "300", history: [{ id: "202", messagesAdded: [added("m-b", "b"), added("m-c", "c")] }] },
      ],
    });
    const { account: a } = await account();
    expect((await syncAccount(db, a, gmailFor(a))).threadsUpdated).toBe(3);
  });

  it("never moves historyId backwards", async () => {
    google = fakeGoogle([], { history: [{ historyId: "90" }] });
    const { account: a } = await account("me@example.com", "100");
    await syncAccount(db, a, gmailFor(a));
    expect((await getAccount(a.id)).historyId).toBe("100");
  });

  it("historyId too old (404) → full resync: new historyId, import restarts", async () => {
    google = fakeGoogle([], { history: "expired", historyId: "9999" });
    const { account: a } = await account();
    await db.update(accounts).set({ deepBackfillCursor: "5", deepBackfillCompletedAt: new Date() }).where(eq(accounts.id, a.id));
    const r = await syncAccount(db, a, gmailFor(a));
    expect(r.fullResync).toBe(true);
    const after = await getAccount(a.id);
    expect(after.historyId).toBe("9999");
    expect(after.backfillCompletedAt).toBeNull();
    expect(after.deepBackfillCompletedAt).toBeNull();
    expect(after.deepBackfillCursor).toBeNull();
  });

  it("only reads from Gmail while syncing", async () => {
    const mail = [{ id: "new1", messages: [fakeMessage({ id: "n1", threadId: "new1" })] }];
    google = fakeGoogle(mail, { history: [{ historyId: "150", history: [{ id: "120", messagesAdded: [added("n1", "new1")] }] }] });
    const { account: a } = await account();
    await syncAccount(db, a, gmailFor(a));
    expect(google.requests.filter((r) => r.url.includes("gmail.googleapis.com")).every((r) => r.method === "GET")).toBe(true);
  });
});

describe("push notifications", () => {
  it("syncs the account that matches the notification's address", async () => {
    const mail = [{ id: "new1", messages: [fakeMessage({ id: "n1", threadId: "new1" })] }];
    google = fakeGoogle(mail, { history: [{ historyId: "150", history: [{ id: "120", messagesAdded: [added("n1", "new1")] }] }] });
    const { account: mine } = await account("me@example.com");
    await account("other@example.com");
    const r = await handlePush(db, "me@example.com", gmailFor);
    expect(r.synced).toBe(true);
    const all = await db.select().from(threads);
    expect(all).toHaveLength(1);
    expect(all[0].accountId).toBe(mine.id);
  });

  it("ignores unknown addresses", async () => {
    google = fakeGoogle([]);
    expect(await handlePush(db, "stranger@example.com", gmailFor)).toEqual({ synced: false });
  });
});

describe("snooze job", () => {
  it("restores due snoozes to the inbox, leaves future ones, and is idempotent", async () => {
    const mail = [
      { id: "due", messages: [fakeMessage({ id: "d1", threadId: "due" })] },
      { id: "future", messages: [fakeMessage({ id: "f1", threadId: "future" })] },
    ];
    google = fakeGoogle(mail);
    const { user, account: a } = await account();
    const dueId = await upsertThread(db, a.id, parseThread(mail[0])!);
    const futureId = await upsertThread(db, a.id, parseThread(mail[1])!);
    const t0 = new Date("2026-12-13T10:00:00Z");
    await applyAction(db, user.id, { clientActionId: "snooze-due-1", threadId: dueId, type: "later", snoozeUntil: new Date("2026-12-13T11:00:00Z") }, gmailFor, t0);
    await applyAction(db, user.id, { clientActionId: "snooze-fut-1", threadId: futureId, type: "later", snoozeUntil: new Date("2026-12-20T08:00:00Z") }, gmailFor, t0);

    const at = new Date("2026-12-13T11:00:30Z");
    expect(await restoreDueSnoozes(db, gmailFor, at)).toEqual({ restored: 1, failed: 0 });
    const states = Object.fromEntries((await db.select().from(threads)).map((t) => [t.gmailThreadId, t.state]));
    expect(states).toEqual({ due: "inbox", future: "later" });
    expect(mail[0].messages[0].labelIds).toContain("INBOX");
    expect(mail[0].messages[0].labelIds).not.toContain("Label_1");

    const modifies = google.requests.filter((r) => r.url.endsWith("/modify")).length;
    expect(await restoreDueSnoozes(db, gmailFor, at)).toEqual({ restored: 0, failed: 0 });
    expect(google.requests.filter((r) => r.url.endsWith("/modify")).length).toBe(modifies);
  });

  it("one failure does not stop the others", async () => {
    const mail = [{ id: "ok", messages: [fakeMessage({ id: "o1", threadId: "ok" })] }];
    google = fakeGoogle(mail);
    const { user, account: a } = await account();
    const okId = await upsertThread(db, a.id, parseThread(mail[0])!);
    const t0 = new Date("2026-12-13T10:00:00Z");
    await applyAction(db, user.id, { clientActionId: "snooze-ok-01", threadId: okId, type: "later", snoozeUntil: new Date("2026-12-13T10:30:00Z") }, gmailFor, t0);
    // A second snoozed thread whose Gmail call will fail.
    const [bad] = await db.insert(threads).values({ accountId: a.id, gmailThreadId: "bad", lastMessageAt: t0, state: "later", snoozeUntil: new Date("2026-12-13T10:15:00Z") }).returning();
    google.state.modifyStatus = 200;
    const failingFor = (acc: Pick<Account, "id" | "refreshTokenEnc" | "userId">) => {
      const client = gmailFor(acc);
      const original = client.modifyThread.bind(client);
      client.modifyThread = async (id, change) => {
        if (id === "bad") throw new Error("boom");
        return original(id, change);
      };
      return client;
    };
    expect(await restoreDueSnoozes(db, failingFor, new Date("2026-12-13T11:00:00Z"))).toEqual({ restored: 1, failed: 1 });
    expect((await db.select().from(threads).where(eq(threads.id, bad.id)))[0].state).toBe("later");
  });
});

describe("watch", () => {
  it("startWatch stores the expiry and a first historyId", async () => {
    google = fakeGoogle([], { historyId: "555", watchExpiration: Date.UTC(2026, 11, 20) });
    const { account: a } = await account("me@example.com", null);
    await startWatch(db, a, gmailFor(a), "projects/p/topics/t");
    const after = await getAccount(a.id);
    expect(after.historyId).toBe("555");
    expect(after.watchExpiresAt?.toISOString()).toBe("2026-12-20T00:00:00.000Z");
    const call = google.requests.find((r) => r.url.endsWith("/watch"));
    expect(call?.body).toEqual({ topicName: "projects/p/topics/t" });
  });

  it("renewWatches only renews missing or expiring watches", async () => {
    google = fakeGoogle([]);
    const { account: fresh } = await account("a@example.com");
    const { account: stale } = await account("b@example.com");
    await db.update(accounts).set({ watchExpiresAt: new Date("2026-12-19T00:00:00Z") }).where(eq(accounts.id, fresh.id));
    await db.update(accounts).set({ watchExpiresAt: new Date("2026-12-13T12:00:00Z") }).where(eq(accounts.id, stale.id));
    const r = await renewWatches(db, gmailFor, "projects/p/topics/t", new Date("2026-12-14T10:00:00Z"));
    expect(r).toEqual({ renewed: 1, failed: 0 });
  });
});

describe("tick", () => {
  it("restores snoozes and polls every imported account", async () => {
    const mail = [{ id: "new1", messages: [fakeMessage({ id: "n1", threadId: "new1" })] }];
    google = fakeGoogle(mail, { history: [{ historyId: "150", history: [{ id: "120", messagesAdded: [added("n1", "new1")] }] }] });
    await account("a@example.com");
    const r = await runTick(db, gmailFor, new Date("2026-12-13T10:00:00Z"));
    expect(r.accounts).toEqual({ synced: 1, failed: 0, needsReauth: 0, cooled: 0, paced: 0 });
    expect(r.watches).toBeNull(); // no topic configured
    expect(await db.select().from(threads)).toHaveLength(1);
  });

  it("counts accounts whose Google login expired without failing the run", async () => {
    google = fakeGoogle([]);
    await account("a@example.com");
    const expired = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as typeof fetch;
    const r = await runTick(db, (a) => gmailForAccount(a, expired), new Date());
    expect(r.accounts).toEqual({ synced: 0, failed: 0, needsReauth: 1, cooled: 0, paced: 0 });
  });

  it("loads days 8-30 in the background, one page per tick, after the quick import", async () => {
    const older = [1, 2, 3].map((i) => ({ id: `old${i}`, messages: [fakeMessage({ id: `old${i}-a`, threadId: `old${i}` })] }));
    google = fakeGoogle([], { pageSize: 2, older });
    const { account: a } = await account();
    const r1 = await runTick(db, gmailFor, new Date());
    expect(r1.imported).toBe(2);
    expect((await getAccount(a.id)).deepBackfillCompletedAt).toBeNull();
    const r2 = await runTick(db, gmailFor, new Date());
    expect(r2.imported).toBe(1);
    expect((await getAccount(a.id)).deepBackfillCompletedAt).not.toBeNull();
    const r3 = await runTick(db, gmailFor, new Date());
    expect(r3.imported).toBe(0);
    expect(await db.select().from(threads)).toHaveLength(3);
  });

  it("does not start the background import before the quick import is done", async () => {
    google = fakeGoogle([], { older: [{ id: "old1", messages: [fakeMessage({ id: "old1-a", threadId: "old1" })] }] });
    const { account: a } = await account();
    await db.update(accounts).set({ backfillCompletedAt: null }).where(eq(accounts.id, a.id));
    const r = await runTick(db, gmailFor, new Date());
    expect(r.imported).toBe(0);
    expect(await db.select().from(threads)).toHaveLength(0);
  });
});
