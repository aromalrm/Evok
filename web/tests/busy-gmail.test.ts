import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, type Account } from "@/db/schema";
import { ApiError, limitMessage } from "@/lib/api";
import { gmailForAccount } from "@/server/accounts";
import { clearLabelCache } from "@/server/actions";
import { GmailClient } from "@/server/google/gmail";
import type { Ranker } from "@/server/ranking/ai";
import { backfillPage } from "@/server/sync/backfill";
import { runTick } from "@/server/sync/jobs";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

// D81: a refused AI key and a busy Gmail.

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});

describe("a refused AI key", () => {
  it("pauses ranking but the sync still succeeds, and logs only a safe code", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle([{ id: "t1", messages: [fakeMessage({ id: "t1m", threadId: "t1" })] }]);
    // An unranked inbox thread, as after an import while the key was bad.
    await backfillPage(db, account.id, new GmailClient(async () => "token", { fetch: google.fetch }), null);
    await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date(), deepBackfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));

    const refused: Ranker = { model: "m", promptVersion: "v", rank: vi.fn(async () => Promise.reject(new Error("openai request failed: 401"))) };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runTick(db, (a: Account) => gmailForAccount(a, google.fetch), new Date(), refused, {}, { ms: 10_000, concurrency: 1 });
    expect(r.accounts).toEqual({ synced: 1, failed: 0, needsReauth: 0 });
    expect(refused.rank).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("ranking paused", "Error");
    expect(log).not.toHaveBeenCalledWith("poll sync failed", expect.anything());
    log.mockRestore();
  });
});

describe("a busy Gmail", () => {
  it("is retried fewer times where someone is waiting", async () => {
    let calls = 0;
    const busy = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: { errors: [{ reason: "rateLimitExceeded" }] } }), { status: 429 });
    }) as typeof fetch;
    const gmail = new GmailClient(async () => "token", { fetch: busy, sleep: async () => {}, retries: 1 });
    await expect(gmail.listThreads({ labelId: "INBOX" })).rejects.toMatchObject({ status: 429, reason: "rateLimitExceeded" });
    expect(calls).toBe(2);
  });

  it("gets its own plain message", () => {
    expect(limitMessage(new ApiError(429, "gmail_rate_limited", 10))).toBe("Gmail is busy right now. Try again in a few seconds.");
  });
});
