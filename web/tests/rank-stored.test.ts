import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, annotations, messages } from "@/db/schema";
import { clearLabelCache } from "@/server/actions";
import { GmailBudgetError } from "@/server/google/budget";
import { GmailClient } from "@/server/google/gmail";
import type { Ranker } from "@/server/ranking/ai";
import { rankPending, storedThread } from "@/server/ranking/rank";
import { startCooldown } from "@/server/sync/cooldown";
import { runTick } from "@/server/sync/jobs";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeMessage } from "./helpers/gmail";

// D88: mail Evok already stores is ranked even while Gmail is refusing the inbox.

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});

function ranker(): Ranker & { rank: ReturnType<typeof vi.fn> } {
  return {
    model: "test-model",
    promptVersion: "rank-test",
    rank: vi.fn(async () => ({ category: "action" as const, score: 90, summary: "Sign the contract.", dueDate: null, needsReply: false, tasks: [] })),
  };
}

async function seed() {
  const { account } = await createUser(db, "me@example.com");
  await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date(), deepBackfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
  const parsed = parseThread({
    id: "t1",
    messages: [fakeMessage({ id: "m1", threadId: "t1", from: "Ada <ada@example.com>", subject: "Contract", text: "Please sign the contract by Friday." })],
  })!;
  const threadId = await upsertThread(db, account.id, parsed);
  const [full] = await db.select().from(accounts).where(eq(accounts.id, account.id));
  return { account: full, threadId };
}

const ranked = async () =>
  (await db.select({ id: annotations.messageId }).from(annotations).innerJoin(messages, eq(messages.id, annotations.messageId))).length;
const noGmail = () => new GmailClient(async () => "token", { budget: async () => Promise.reject(new Error("Gmail must not be called")) });

describe("ranking from Evok's stored copy (D88)", () => {
  it("rebuilds a thread from the database", async () => {
    const { threadId } = await seed();
    const t = (await storedThread(db, threadId))!;
    expect(t.gmailThreadId).toBe("t1");
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0].bodyText).toContain("sign the contract");
    expect(t.messages[0].bulkHeaders.listUnsubscribe).toBe(false);
  });

  it("ranks with no Gmail client at all", async () => {
    const { account } = await seed();
    const r = ranker();
    expect(await rankPending(db, account, account.email, null, r)).toBe(1);
    expect(r.rank).toHaveBeenCalledOnce();
    expect(await ranked()).toBe(1);
  });

  it("falls back to the stored copy when Gmail is busy", async () => {
    const { account } = await seed();
    const busy = new GmailClient(async () => "token", { budget: async () => Promise.reject(new GmailBudgetError(60)) });
    expect(await rankPending(db, account, account.email, busy, ranker())).toBe(1);
  });

  it("still fails on other Gmail errors, so a real problem is not hidden", async () => {
    const { account } = await seed();
    await expect(rankPending(db, account, account.email, noGmail(), ranker())).rejects.toThrow("Gmail must not be called");
  });

  it("the minute job ranks a cooling inbox's stored mail without calling Gmail", async () => {
    const { account } = await seed();
    await startCooldown(db, account, new Date(), null);
    const gmailFor = vi.fn(() => noGmail());
    const r = await runTick(db, gmailFor, new Date(), ranker(), {}, { ms: 10_000, concurrency: 1 });
    expect(r.accounts.cooled).toBe(1);
    expect(r.ranked).toBe(1);
    expect(gmailFor).not.toHaveBeenCalled();
  });
});
