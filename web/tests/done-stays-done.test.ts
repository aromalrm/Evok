import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, tasks, threads, type Account } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { applyAction, clearLabelCache } from "@/server/actions";
import type { GmailHistoryRecord, GmailThread } from "@/server/google/gmail";
import { resetPace } from "@/server/google/pace";
import { syncAccount } from "@/server/sync/incremental";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

vi.mock("@/db", () => ({ JOB_POOL: 8, getDb: () => null, getDbPing: () => null }));

// D128: a Done stays done. Production had an email back in the Inbox 11 days after its Done:
// a sync's copy of the thread, read from Gmail just before the Done, was written over it.
let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  resetPace();
  clearLabelCache();
});

const NOW = new Date("2027-01-02T10:00:00Z");
const clone = (t: GmailThread): GmailThread => JSON.parse(JSON.stringify(t));
const ref = (id: string, threadId: string, labelIds: string[], after: string[]) => ({ message: { id, threadId, labelIds: after }, labelIds });

async function setup() {
  const mail: GmailThread[] = [
    {
      id: "g1",
      historyId: "500",
      messages: [
        fakeMessage({ id: "m1", threadId: "g1", labels: ["INBOX", "UNREAD"], at: new Date("2027-01-01T09:00:00Z") }),
        fakeMessage({ id: "m2", threadId: "g1", labels: ["INBOX", "UNREAD"], at: new Date("2027-01-01T10:00:00Z") }),
      ],
    },
  ];
  const google = fakeGoogle(mail, { historyId: "600" });
  const { user, account } = await createUser(db, "me@example.com");
  await db.update(accounts).set({ historyId: "400", backfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
  const [a] = await db.select().from(accounts).where(eq(accounts.id, account.id));
  const threadId = await upsertThread(db, account.id, parseThread(mail[0])!);
  const gmailFor = (x: Account) => gmailForAccount(x, google.fetch);
  const done = () => applyAction(db, user.id, { clientActionId: "done-000001", threadId, type: "done" }, gmailFor, NOW);
  const state = async () => (await db.select().from(threads).where(eq(threads.id, threadId)))[0];
  const labels = async () => (await db.select().from(messages).where(eq(messages.threadId, threadId)).orderBy(messages.sentAt)).map((m) => m.labels);
  return { mail, google, a, threadId, done, state, labels, gmail: gmailFor(a as Account) };
}

describe("a Done stays done (D128)", () => {
  it("a sync's copy read just before the Done never brings the email back", async () => {
    const s = await setup();
    const readBefore = clone(s.mail[0]); // a sync read the thread (still in the inbox) ...
    await s.done(); // ... then the person marked it Done ...
    await upsertThread(db, s.a.id, parseThread(readBefore)!); // ... then the sync wrote its copy.
    expect((await s.state()).state).toBe("done");
    expect(await s.labels()).toEqual([["UNREAD"], ["UNREAD"]]);
  });

  it("stores Gmail's labels for every message, so reading one later keeps the thread done", async () => {
    const s = await setup();
    await s.done();
    expect((await s.state()).gmailHistoryId).toBe(501);
    // Read in Gmail afterwards: only m1 changes. Left with INBOX, m2 used to pull it back.
    s.google.state.history = [{ historyId: "600", history: [{ id: "502", labelsRemoved: [ref("m1", "g1", ["UNREAD"], [])] }] }];
    await syncAccount(db, { ...s.a, historyId: "501" }, s.gmail);
    expect((await s.state()).state).toBe("done");
  });

  it("skips a label event older than the Done (two syncs running at once)", async () => {
    const s = await setup();
    await s.done();
    // An event from before the Done (id 499), handled late by a second sync, still shows INBOX.
    const old: GmailHistoryRecord = { id: "499", labelsRemoved: [ref("m1", "g1", ["UNREAD"], ["INBOX"])] };
    s.google.state.history = [{ historyId: "600", history: [old] }];
    await syncAccount(db, { ...s.a, historyId: "400" }, s.gmail);
    expect((await s.state()).state).toBe("done");
    expect(await s.labels()).toEqual([["UNREAD"], ["UNREAD"]]);
  });

  it("the reply path: the thread re-read after sending can't undo a Done made meanwhile", async () => {
    const s = await setup();
    const afterSend = clone(s.mail[0]);
    afterSend.messages!.push(fakeMessage({ id: "sent1", threadId: "g1", labels: ["SENT"], at: new Date("2027-01-02T09:59:00Z") }));
    await s.done(); // "Send and done": the Done lands while the re-read is on its way
    await upsertThread(db, s.a.id, parseThread(afterSend)!);
    expect((await s.state()).state).toBe("done");
  });

  it("still follows real changes: moved back to the inbox in Gmail", async () => {
    const s = await setup();
    await s.done();
    for (const m of s.mail[0].messages!) m.labelIds = ["INBOX"];
    s.mail[0].historyId = "503";
    s.google.state.history = [{ historyId: "600", history: [{ id: "503", labelsAdded: [ref("m2", "g1", ["INBOX"], ["INBOX"])] }] }];
    await syncAccount(db, { ...s.a, historyId: "501" }, s.gmail);
    expect((await s.state()).state).toBe("inbox");
  });

  it("still follows real changes: new mail in the thread brings it back", async () => {
    const s = await setup();
    await s.done();
    s.mail[0].messages!.push(fakeMessage({ id: "m3", threadId: "g1", labels: ["INBOX", "UNREAD"], at: new Date("2027-01-02T11:00:00Z") }));
    s.mail[0].historyId = "504";
    s.google.state.history = [{ historyId: "600", history: [{ id: "504", messagesAdded: [ref("m3", "g1", [], ["INBOX", "UNREAD"])] }] }];
    await syncAccount(db, { ...s.a, historyId: "501" }, s.gmail);
    expect((await s.state()).state).toBe("inbox");
  });

  it("a To-do move stays put against a stale copy too", async () => {
    const s = await setup();
    const readBefore = clone(s.mail[0]);
    const [u] = await db.select().from(accounts).where(eq(accounts.id, s.a.id));
    await applyAction(db, u.userId, { clientActionId: "later-00001", threadId: s.threadId, type: "later" }, (x) => gmailForAccount(x, s.google.fetch), NOW);
    await upsertThread(db, s.a.id, parseThread(readBefore)!);
    expect((await s.state()).state).toBe("later");
  });
});

describe("a Done Gmail refused is carried out by the server (D128)", () => {
  it("the minute job applies it, even though the phone never sends it again", async () => {
    const { retryRefusedActions } = await import("@/server/sync/retry-actions");
    const s = await setup();
    s.google.state.modifyStatus = 429; // Gmail out of quota, as on 29 Dec
    await expect(s.done()).rejects.toBeTruthy();
    expect((await s.state()).state).toBe("inbox");
    s.google.state.modifyStatus = 200; // quota back; the phone was closed meanwhile
    const r = await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date());
    expect(r).toEqual({ applied: 1, failed: 0 });
    expect((await s.state()).state).toBe("done");
    expect(await s.labels()).toEqual([["UNREAD"], ["UNREAD"]]);
    // Once applied it is not retried again.
    expect(await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date())).toEqual({ applied: 0, failed: 0 });
  });

  it("a newer swipe on the same email wins: the refused one is not replayed over it", async () => {
    const { retryRefusedActions } = await import("@/server/sync/retry-actions");
    const s = await setup();
    s.google.state.modifyStatus = 429;
    await expect(s.done()).rejects.toBeTruthy();
    s.google.state.modifyStatus = 200;
    const [u] = await db.select().from(accounts).where(eq(accounts.id, s.a.id));
    await applyAction(db, u.userId, { clientActionId: "later-00002", threadId: s.threadId, type: "later" }, (x) => gmailForAccount(x, s.google.fetch), NOW);
    expect(await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date())).toEqual({ applied: 0, failed: 0 });
    expect((await s.state()).state).toBe("later");
  });

  it("skips inboxes Gmail asked to wait, and stops an inbox at its first refusal", async () => {
    const { retryRefusedActions } = await import("@/server/sync/retry-actions");
    const s = await setup();
    s.google.state.modifyStatus = 429;
    await expect(s.done()).rejects.toBeTruthy();
    expect(await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date(), { skipAccounts: [s.a.id] })).toEqual({ applied: 0, failed: 0 });
    const r = await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date());
    expect(r).toEqual({ applied: 0, failed: 1 });
  });
});

describe("Done finishes the email's tasks too (D128)", () => {
  it("ticks its open tasks; Undo unticks exactly those, not one ticked by hand", async () => {
    const s = await setup();
    const [m1, m2] = await db.select().from(messages).where(eq(messages.threadId, s.threadId)).orderBy(messages.sentAt);
    const earlier = new Date("2027-01-01T12:00:00Z");
    await db.insert(tasks).values([
      { accountId: s.a.id, messageId: m1.id, position: 0, titleEnc: "x" },
      { accountId: s.a.id, messageId: m2.id, position: 0, titleEnc: "y" },
      { accountId: s.a.id, messageId: m2.id, position: 1, titleEnc: "z", doneAt: earlier },
    ]);
    await s.done();
    const after = await db.select().from(tasks).orderBy(tasks.titleEnc);
    expect(after.every((t) => t.doneAt !== null)).toBe(true);
    expect(after.find((t) => t.titleEnc === "z")!.doneAt).toEqual(earlier);

    const [u] = await db.select().from(accounts).where(eq(accounts.id, s.a.id));
    await applyAction(db, u.userId, { clientActionId: "undo-000001", threadId: s.threadId, type: "undo" }, (x) => gmailForAccount(x, s.google.fetch), NOW);
    const back = await db.select().from(tasks).orderBy(tasks.titleEnc);
    expect(back.map((t) => [t.titleEnc, t.doneAt])).toEqual([["x", null], ["y", null], ["z", earlier]]);
  });

  it("other threads' tasks are untouched", async () => {
    const s = await setup();
    const other = await upsertThread(db, s.a.id, parseThread({ id: "g2", historyId: "700", messages: [fakeMessage({ id: "o1", threadId: "g2" })] })!);
    const [om] = await db.select().from(messages).where(eq(messages.threadId, other));
    await db.insert(tasks).values({ accountId: s.a.id, messageId: om.id, position: 0, titleEnc: "other" });
    await s.done();
    const [t] = await db.select().from(tasks);
    expect(t.doneAt).toBeNull();
  });
});

describe("review fixes (D128)", () => {
  it("each label event is checked on its own: an old archive can't undo a newer Undo", async () => {
    const s = await setup();
    await s.done(); // version 501
    const [u] = await db.select().from(accounts).where(eq(accounts.id, s.a.id));
    await applyAction(db, u.userId, { clientActionId: "undo-000002", threadId: s.threadId, type: "undo" }, (x) => gmailForAccount(x, s.google.fetch), NOW); // 502, back in inbox
    // Without spelled-out labels: 490 removes INBOX (before the Undo), 610 adds STARRED.
    s.google.state.history = [{ historyId: "700", history: [
      { id: "490", labelsRemoved: [{ message: { id: "m1", threadId: "g1" }, labelIds: ["INBOX"] }] },
      { id: "610", labelsAdded: [{ message: { id: "m1", threadId: "g1" }, labelIds: ["STARRED"] }] },
    ] }];
    await syncAccount(db, { ...s.a, historyId: "400" }, s.gmail);
    expect((await s.state()).state).toBe("inbox");
    expect((await s.labels())[0]).toEqual(expect.arrayContaining(["INBOX", "STARRED"]));
  });

  it("a stale copy is not ranked: no AI call, no notification for a finished email", async () => {
    const s = await setup();
    await s.done();
    s.mail[0].historyId = "450"; // Gmail answers with an older copy (read before the Done)
    for (const m of s.mail[0].messages!) m.labelIds = ["INBOX", "UNREAD"];
    const seen: string[] = [];
    s.google.state.history = [{ historyId: "700", history: [{ id: "505", messagesAdded: [ref("m2", "g1", [], ["INBOX"])] }] }];
    await syncAccount(db, { ...s.a, historyId: "501" }, s.gmail, { onThread: async (t) => void seen.push(t.gmailThreadId) });
    expect(seen).toEqual([]);
    expect((await s.state()).state).toBe("done");
  });

  it("the server retry skips a Done once new mail came into the thread", async () => {
    const { retryRefusedActions } = await import("@/server/sync/retry-actions");
    const s = await setup();
    s.google.state.modifyStatus = 429;
    await expect(s.done()).rejects.toBeTruthy();
    s.google.state.modifyStatus = 200;
    await db.update(threads).set({ lastMessageAt: new Date(Date.now() + 60_000) }).where(eq(threads.id, s.threadId));
    expect(await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date())).toEqual({ applied: 0, failed: 0 });
    expect((await s.state()).state).toBe("inbox");
  });

  it("the server retry doesn't replay a Done older than a day", async () => {
    const { retryRefusedActions } = await import("@/server/sync/retry-actions");
    const s = await setup();
    s.google.state.modifyStatus = 429;
    await expect(s.done()).rejects.toBeTruthy();
    s.google.state.modifyStatus = 200;
    expect(await retryRefusedActions(db, (x) => gmailForAccount(x, s.google.fetch), new Date(Date.now() + 25 * 3_600_000))).toEqual({ applied: 0, failed: 0 });
  });
});
