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
    const google = fakeGoogle([
      { id: "t1", messages: [fakeMessage({ id: "t1m", threadId: "t1" })] },
    ]);
    // An unranked inbox thread, as after an import while the key was bad.
    await backfillPage(
      db,
      account.id,
      new GmailClient(async () => "token", { fetch: google.fetch }),
      null,
    );
    await db
      .update(accounts)
      .set({
        historyId: "100",
        backfillCompletedAt: new Date(),
        deepBackfillCompletedAt: new Date(),
      })
      .where(eq(accounts.id, account.id));

    const refused: Ranker = {
      model: "m",
      promptVersion: "v",
      rank: vi.fn(async () =>
        Promise.reject(new Error("openai request failed: 401")),
      ),
    };
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runTick(
      db,
      (a: Account) => gmailForAccount(a, google.fetch),
      new Date(),
      refused,
      {},
      { ms: 10_000, concurrency: 1 },
    );
    expect(r.accounts).toEqual({
      synced: 1,
      failed: 0,
      needsReauth: 0,
      cooled: 0,
      paced: 0,
    });
    expect(refused.rank).toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith("ranking paused", "Error");
    expect(log).not.toHaveBeenCalledWith("poll sync failed", expect.anything());
    log.mockRestore();
  });
});

describe("a busy Gmail", () => {
  it("is not retried when Gmail refuses for its rate limit, since every try counts against the quota (D96)", async () => {
    let calls = 0;
    const busy = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          error: { errors: [{ reason: "rateLimitExceeded" }] },
        }),
        { status: 429 },
      );
    }) as typeof fetch;
    const gmail = new GmailClient(async () => "token", {
      fetch: busy,
      sleep: async () => {},
      retries: 4,
    });
    await expect(gmail.listThreads({ labelId: "INBOX" })).rejects.toMatchObject(
      { status: 429, reason: "rateLimitExceeded" },
    );
    expect(calls).toBe(1);
    calls = 0;
    const busy403 = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          error: { errors: [{ reason: "rateLimitExceeded" }] },
        }),
        { status: 403 },
      );
    }) as typeof fetch;
    await expect(
      new GmailClient(async () => "token", {
        fetch: busy403,
        sleep: async () => {},
        retries: 4,
      }).getProfile(),
    ).rejects.toMatchObject({ status: 403 });
    expect(calls).toBe(1);
  });

  it("still retries a Gmail server error, fewer times where someone is waiting", async () => {
    let calls = 0;
    const down = (async () => {
      calls++;
      return new Response("{}", { status: 503 });
    }) as typeof fetch;
    const gmail = new GmailClient(async () => "token", {
      fetch: down,
      sleep: async () => {},
      retries: 1,
    });
    await expect(gmail.listThreads({ labelId: "INBOX" })).rejects.toMatchObject(
      { status: 503 },
    );
    expect(calls).toBe(2);
  });

  it("gets its own plain message", () => {
    expect(limitMessage(new ApiError(429, "gmail_rate_limited", 10))).toBe(
      "Gmail is busy right now. Try again in a few seconds.",
    );
  });
});

describe("Gmail cool-down (D82)", () => {
  const busy = (async () =>
    new Response(
      JSON.stringify({ error: { errors: [{ reason: "rateLimitExceeded" }] } }),
      { status: 429 },
    )) as typeof fetch;

  it("doubles the wait up to 30 minutes", async () => {
    const { cooldownMs } = await import("@/server/sync/cooldown");
    expect([1, 2, 3, 4, 5, 6].map((n) => cooldownMs(n) / 60_000)).toEqual([
      2, 4, 8, 16, 30, 30,
    ]);
  });

  it("leaves a rate-limited account alone until the wait is over, then clears it after a good sync", async () => {
    const { account } = await createUser(db, "me@example.com");
    await db
      .update(accounts)
      .set({
        historyId: "100",
        backfillCompletedAt: new Date(),
        deepBackfillCompletedAt: new Date(),
      })
      .where(eq(accounts.id, account.id));
    const google = fakeGoogle([]);
    let calls = 0;
    const counting = (f: typeof fetch) =>
      (async (i: RequestInfo | URL, init?: RequestInit) => {
        if (String(i).includes("gmail.googleapis.com")) calls++;
        return f(i, init);
      }) as typeof fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t0 = new Date("2026-12-29T10:00:00Z");
    const tick = (at: Date, f: typeof fetch) =>
      runTick(
        db,
        () =>
          new GmailClient(async () => "token", {
            fetch: counting(f),
            sleep: async () => {},
          }),
        at,
        null,
        {},
        { ms: 10_000, concurrency: 1 },
      );

    let r = await tick(t0, busy);
    expect(r.accounts).toMatchObject({ synced: 0, failed: 0, cooled: 1 });
    expect(warn).toHaveBeenCalledWith(
      "gmail cooldown",
      expect.stringContaining('{"minutes":2,'),
    );

    // A minute later: Gmail is not asked at all.
    calls = 0;
    r = await tick(new Date(t0.getTime() + 60_000), google.fetch);
    expect(calls).toBe(0);
    expect(r.accounts).toMatchObject({ synced: 0, cooled: 1 });

    // Busy again after the wait: the wait doubles.
    r = await tick(new Date(t0.getTime() + 3 * 60_000), busy);
    expect(warn).toHaveBeenLastCalledWith(
      "gmail cooldown",
      expect.stringContaining('{"minutes":4,'),
    );

    // After that wait a good sync clears it, so the next refusal starts at 2 minutes again.
    r = await tick(new Date(t0.getTime() + 8 * 60_000), google.fetch);
    expect(r.accounts).toMatchObject({ synced: 1, cooled: 0, paced: 0 });
    await tick(new Date(t0.getTime() + 9 * 60_000), busy);
    expect(warn).toHaveBeenLastCalledWith(
      "gmail cooldown",
      expect.stringContaining('{"minutes":2,'),
    );
    warn.mockRestore();
  });
});

describe("snoozes and watches wait during a cool-down (D83)", () => {
  it("skips a cooling account's snooze restore and watch renewal, then does both once the wait is over", async () => {
    const { startCooldown } = await import("@/server/sync/cooldown");
    const { threads } = await import("@/db/schema");
    const { account } = await createUser(db, "me@example.com");
    await db
      .update(accounts)
      .set({
        historyId: "100",
        backfillCompletedAt: new Date(),
        deepBackfillCompletedAt: new Date(),
      })
      .where(eq(accounts.id, account.id));
    const google = fakeGoogle([
      { id: "s1", messages: [fakeMessage({ id: "s1m", threadId: "s1" })] },
    ]);
    await backfillPage(
      db,
      account.id,
      new GmailClient(async () => "token", { fetch: google.fetch }),
      null,
    );
    const t0 = new Date("2026-12-29T10:00:00Z");
    await db
      .update(threads)
      .set({ state: "later", snoozeUntil: new Date(t0.getTime() - 60_000) });
    await startCooldown(db, account, t0); // waits 2 minutes

    const prev = process.env.GMAIL_PUBSUB_TOPIC;
    process.env.GMAIL_PUBSUB_TOPIC = "projects/p/topics/t";
    try {
      google.requests.length = 0;
      const tick = (at: Date) =>
        runTick(
          db,
          (a: Account) => gmailForAccount(a, google.fetch),
          at,
          null,
          {},
          { ms: 10_000, concurrency: 1 },
        );
      let r = await tick(new Date(t0.getTime() + 60_000));
      expect(r.snoozes).toEqual({ restored: 0, failed: 0 });
      expect(r.watches).toEqual({ renewed: 0, failed: 0 });
      expect(
        google.requests.filter((q) => q.url.includes("gmail.googleapis.com")),
      ).toHaveLength(0);

      r = await tick(new Date(t0.getTime() + 3 * 60_000));
      expect(r.snoozes).toEqual({ restored: 1, failed: 0 });
      expect(r.watches?.renewed).toBe(1);
    } finally {
      if (prev === undefined) delete process.env.GMAIL_PUBSUB_TOPIC;
      else process.env.GMAIL_PUBSUB_TOPIC = prev;
    }
  });
});
