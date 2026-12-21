import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { actions, threads, type Account } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { applyAction, clearLabelCache, parseActionInput } from "@/server/actions";
import { HttpError } from "@/server/http";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

const NOW = new Date("2026-12-13T10:00:00Z");
const TOMORROW = new Date("2026-12-14T08:00:00Z");

let db: Db;
let mail: ReturnType<typeof mkMail>;
let google: ReturnType<typeof fakeGoogle>;
const gmailFor = (account: Account) => gmailForAccount(account, google.fetch);

function mkMail() {
  return [{ id: "g1", messages: [fakeMessage({ id: "m1", threadId: "g1", labels: ["INBOX", "UNREAD"] })] }];
}

async function setup(email = "me@example.com") {
  const { user, account } = await createUser(db, email);
  const threadId = await upsertThread(db, account.id, parseThread(mail[0])!);
  return { user, account, threadId };
}

const labelsInGmail = () => mail[0].messages[0].labelIds;
const modifyCalls = () => google.requests.filter((r) => r.url.endsWith("/modify"));

beforeEach(async () => {
  db = await createTestDb();
  mail = mkMail();
  google = fakeGoogle(mail);
  clearLabelCache();
});

describe("Done", () => {
  it("removes INBOX in Gmail and marks the thread done", async () => {
    const { user, threadId } = await setup();
    const r = await applyAction(db, user.id, { clientActionId: "action-0001", threadId, type: "done" }, gmailFor, NOW);
    expect(r.thread.state).toBe("done");
    expect(labelsInGmail()).toEqual(["UNREAD"]);
    const [t] = await db.select().from(threads).where(eq(threads.id, threadId));
    expect(t.state).toBe("done");
    const [a] = await db.select().from(actions);
    expect(a).toMatchObject({ type: "done", status: "applied", clientActionId: "action-0001" });
  });

  it("is idempotent by clientActionId: a retry makes no second Gmail call", async () => {
    const { user, threadId } = await setup();
    const input = { clientActionId: "action-0001", threadId, type: "done" as const };
    await applyAction(db, user.id, input, gmailFor, NOW);
    await applyAction(db, user.id, input, gmailFor, NOW);
    expect(modifyCalls()).toHaveLength(1);
    expect(await db.select().from(actions)).toHaveLength(1);
  });

  it("refuses to reuse a clientActionId for a different action", async () => {
    const { user, threadId } = await setup();
    await applyAction(db, user.id, { clientActionId: "action-0001", threadId, type: "done" }, gmailFor, NOW);
    await expect(
      applyAction(db, user.id, { clientActionId: "action-0001", threadId, type: "undo" }, gmailFor, NOW),
    ).rejects.toMatchObject({ status: 409 });
  });
});

describe("Later", () => {
  it("creates the Later label once, moves the thread out of the inbox and stores snooze_until", async () => {
    const { user, threadId } = await setup();
    const r = await applyAction(db, user.id, { clientActionId: "action-0002", threadId, type: "later", snoozeUntil: TOMORROW }, gmailFor, NOW);
    expect(r.thread).toMatchObject({ state: "later", snoozeUntil: TOMORROW.toISOString() });
    expect(google.labels).toEqual([{ id: "Label_1", name: "Later" }]);
    expect(labelsInGmail()).toEqual(["UNREAD", "Label_1"]);
    const [t] = await db.select().from(threads).where(eq(threads.id, threadId));
    expect(t.snoozeUntil?.toISOString()).toBe(TOMORROW.toISOString());
  });

  it("reuses an existing Later label", async () => {
    google = fakeGoogle(mail, { labels: [{ id: "Label_99", name: "later" }] });
    const { user, threadId } = await setup();
    await applyAction(db, user.id, { clientActionId: "action-0003", threadId, type: "later", snoozeUntil: TOMORROW }, gmailFor, NOW);
    expect(google.requests.some((r) => r.method === "POST" && r.url.endsWith("/labels"))).toBe(false);
    expect(labelsInGmail()).toContain("Label_99");
  });

  it.each([
    ["in the past", new Date("2026-12-12T00:00:00Z")],
    ["over a year away", new Date("2028-01-01T00:00:00Z")],
    ["invalid", new Date("nope")],
  ])("rejects a snooze time %s", async (_label, snoozeUntil) => {
    const { user, threadId } = await setup();
    await expect(
      applyAction(db, user.id, { clientActionId: "action-0004", threadId, type: "later", snoozeUntil }, gmailFor, NOW),
    ).rejects.toMatchObject({ status: 400, code: "invalid_snooze_until" });
    expect(modifyCalls()).toHaveLength(0);
  });
});

describe("Later without a date (D59)", () => {
  it("moves the thread to Later with no return time, and it stays there", async () => {
    const { user, threadId } = await setup();
    const r = await applyAction(db, user.id, { clientActionId: "action-0020", threadId, type: "later" }, gmailFor, NOW);
    expect(r.thread).toMatchObject({ state: "later", snoozeUntil: null });
    expect(labelsInGmail()).not.toContain("INBOX");
    const { restoreDueSnoozes } = await import("@/server/sync/snooze");
    await restoreDueSnoozes(db, gmailFor, new Date("2027-12-01T00:00:00Z"));
    const [t] = await db.select().from(threads).where(eq(threads.id, threadId));
    expect(t.state).toBe("later");
  });
});

describe("Undo", () => {
  it("brings a snoozed thread back: INBOX added, Later removed, snooze cleared", async () => {
    const { user, threadId } = await setup();
    await applyAction(db, user.id, { clientActionId: "action-0005", threadId, type: "later", snoozeUntil: TOMORROW }, gmailFor, NOW);
    const r = await applyAction(db, user.id, { clientActionId: "action-0006", threadId, type: "undo" }, gmailFor, NOW);
    expect(r.thread).toMatchObject({ state: "inbox", snoozeUntil: null });
    expect(labelsInGmail()).toEqual(["UNREAD", "INBOX"]);
  });

  it("brings a done thread back to the inbox", async () => {
    const { user, threadId } = await setup();
    await applyAction(db, user.id, { clientActionId: "action-0007", threadId, type: "done" }, gmailFor, NOW);
    await applyAction(db, user.id, { clientActionId: "action-0008", threadId, type: "undo" }, gmailFor, NOW);
    expect(labelsInGmail()).toContain("INBOX");
    const [t] = await db.select().from(threads).where(eq(threads.id, threadId));
    expect(t.state).toBe("inbox");
  });
});

describe("safety and failures", () => {
  it("cannot act on another user's thread", async () => {
    const { threadId } = await setup("a@example.com");
    const { user: other } = await createUser(db, "b@example.com");
    await expect(
      applyAction(db, other.id, { clientActionId: "action-0009", threadId, type: "done" }, gmailFor, NOW),
    ).rejects.toMatchObject({ status: 404 });
    expect(modifyCalls()).toHaveLength(0);
  });

  it("marks the action failed when Gmail errors, and a retry with the same id succeeds", async () => {
    const { user, threadId } = await setup();
    google.state.modifyStatus = 403;
    const input = { clientActionId: "action-0010", threadId, type: "done" as const };
    await expect(applyAction(db, user.id, input, gmailFor, NOW)).rejects.toMatchObject({ status: 502 });
    expect((await db.select().from(actions))[0].status).toBe("failed");
    expect((await db.select().from(threads))[0].state).toBe("inbox");

    google.state.modifyStatus = 200;
    await applyAction(db, user.id, input, gmailFor, NOW);
    expect((await db.select().from(actions))[0].status).toBe("applied");
  });

  it("treats a thread deleted in Gmail as done", async () => {
    const { user, account } = await createUser(db, "me@example.com");
    const ghost = parseThread({ id: "deleted", messages: [fakeMessage({ threadId: "deleted" })] })!;
    const threadId = await upsertThread(db, account.id, ghost);
    const r = await applyAction(db, user.id, { clientActionId: "action-0011", threadId, type: "done" }, gmailFor, NOW);
    expect(r.thread.state).toBe("done");
  });
});

describe("parseActionInput", () => {
  const ok = { clientActionId: "abcdef0123", threadId: "11111111-1111-4111-8111-111111111111" };
  it("accepts Later without a date (D59)", () => {
    expect(parseActionInput({ ...ok, type: "later" })).toMatchObject({ type: "later", snoozeUntil: undefined });
    expect(parseActionInput({ ...ok, type: "later", snoozeUntil: null })).toMatchObject({ type: "later", snoozeUntil: undefined });
  });
  it("accepts valid input", () => {
    expect(parseActionInput({ ...ok, type: "later", snoozeUntil: TOMORROW.toISOString() })).toMatchObject({ type: "later" });
  });
  it.each([
    [{ ...ok, type: "archive" }],
    [{ ...ok, clientActionId: "short", type: "done" }],
    [{ ...ok, threadId: "nope", type: "done" }],
    [{ ...ok, type: "later", snoozeUntil: 5 }],
    [null],
  ])("rejects %j", (body) => {
    expect(() => parseActionInput(body)).toThrow(HttpError);
  });
});
