import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, like } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, rateLimits, type Account } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { clearLabelCache } from "@/server/actions";
import { BACKGROUND_UNITS, gmailBudget, GmailBudgetError, SCREEN_UNITS } from "@/server/google/budget";
import { fetchWithBackoff, retryAtFrom } from "@/server/google/fetch";
import { GmailClient } from "@/server/google/gmail";
import { errorRef } from "@/server/http";
import { backfillPage } from "@/server/sync/backfill";
import { longLimited, startCooldown } from "@/server/sync/cooldown";
import { MAX_THREADS_PER_SYNC, syncAccount } from "@/server/sync/incremental";
import { handlePush, runTick } from "@/server/sync/jobs";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

// D84: Evok's own Gmail allowance per inbox, Gmail's retry time, and paced catch-up.

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});
afterEach(() => vi.useRealTimers());

async function imported(email = "me@example.com") {
  const { account } = await createUser(db, email);
  await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date(), deepBackfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
  return (await db.select().from(accounts).where(eq(accounts.id, account.id)))[0];
}

const busyUntil = (at: Date) =>
  (async () =>
    new Response(JSON.stringify({ error: { code: 429, message: `User-rate limit exceeded.  Retry after ${at.toISOString()}`, errors: [{ reason: "rateLimitExceeded" }] } }), {
      status: 429,
    })) as typeof fetch;

describe("the Gmail allowance", () => {
  it("stops background work first, keeps room for screens, and starts again each minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-29T10:00:05Z"));
    const account = await imported();
    const background = gmailBudget(db, account.userId, account.id, "background");
    const screen = gmailBudget(db, account.userId, account.id, "screen");
    await background(BACKGROUND_UNITS);
    const err = await background(10).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GmailBudgetError);
    expect((err as GmailBudgetError).retryAfter).toBe(55);
    // The refused 10 units count too, so screens have the rest of the allowance less those.
    await screen(SCREEN_UNITS - BACKGROUND_UNITS - 10);
    await expect(screen(1)).rejects.toBeInstanceOf(GmailBudgetError);

    vi.setSystemTime(new Date("2026-12-29T10:01:00Z"));
    await background(BACKGROUND_UNITS);
  });

  it("is checked before the call, so a refused call never reaches Gmail", async () => {
    let calls = 0;
    const gmail = new GmailClient(async () => "token", {
      fetch: (async () => {
        calls++;
        return new Response("{}");
      }) as typeof fetch,
      budget: async () => {
        throw new GmailBudgetError(30);
      },
    });
    await expect(gmail.getThread("t1")).rejects.toBeInstanceOf(GmailBudgetError);
    expect(calls).toBe(0);
  });

  it("turns into a 429 a screen can wait out, and a safe log label", async () => {
    const { handle } = await import("@/server/http");
    const res = await handle(async () => {
      throw new GmailBudgetError(42);
    })();
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
    expect((await res.json()).error).toBe("gmail_rate_limited");
    expect(errorRef(new GmailBudgetError(1))).toBe("GmailBudgetError");
  });

  it("pauses an inbox in the minute job without counting it as Gmail refusing", async () => {
    const account = await imported();
    const r = await runTick(
      db,
      () => new GmailClient(async () => "token", { budget: async () => Promise.reject(new GmailBudgetError(20)) }),
      new Date(),
      null,
      {},
      { ms: 10_000, concurrency: 1 },
    );
    expect(r.accounts).toMatchObject({ synced: 0, failed: 0, cooled: 0, paced: 1 });
    const rows = await db.select().from(rateLimits).where(and(eq(rateLimits.userId, account.userId), like(rateLimits.bucket, "gmail_cooldown:%")));
    expect(rows).toHaveLength(0);
  });

  it("stops an import page rather than skipping mail", async () => {
    const account = await imported();
    const google = fakeGoogle([{ id: "t1", messages: [fakeMessage({ id: "m1", threadId: "t1" })] }]);
    let used = 0;
    const gmail = new GmailClient(async () => "token", {
      fetch: google.fetch,
      budget: async (units) => {
        used += units;
        if (used > 10) throw new GmailBudgetError(5); // the list call fits, the thread does not
      },
    });
    await expect(backfillPage(db, account.id, gmail, null)).rejects.toBeInstanceOf(GmailBudgetError);
  });
});

describe("Gmail's own retry time", () => {
  const now = Date.parse("2026-12-29T10:00:00Z");

  it("is read from the refusal, and nothing else from the message", () => {
    const body = (message: string) => ({ error: { message, errors: [{ reason: "rateLimitExceeded" }] } });
    expect(retryAtFrom(body("User-rate limit exceeded.  Retry after 2026-12-29T10:45:00.000Z"), now)?.toISOString()).toBe("2026-12-29T10:45:00.000Z");
    expect(retryAtFrom(body("User-rate limit exceeded."), now)).toBeNull();
    expect(retryAtFrom(body("Retry after 2026-12-29T09:00:00Z"), now)).toBeNull(); // already past
    expect(retryAtFrom(body("Retry after 2027-01-05T09:00:00Z"), now)).toBeNull(); // more than a day off
    expect(retryAtFrom({ error: "rate_limited" }, now)).toBeNull();
  });

  it("is not waited out inside a request when it is far off", async () => {
    let calls = 0;
    const far = busyUntil(new Date(Date.now() + 30 * 60_000));
    const counting = (async (u: RequestInfo | URL, i?: RequestInit) => {
      calls++;
      return far(u, i);
    }) as typeof fetch;
    const res = await fetchWithBackoff("https://gmail.googleapis.com/x", {}, { fetch: counting, sleep: async () => {} });
    expect(res.status).toBe(429);
    expect(calls).toBe(1);
  });

  it("sets the wait when it is longer than Evok's own", async () => {
    const account = await imported();
    const t0 = new Date("2026-12-29T10:00:00Z");
    expect(await startCooldown(db, account, t0, new Date(t0.getTime() + 45 * 60_000))).toBe(45 * 60_000);
    expect(await startCooldown(db, account, t0, new Date(t0.getTime() + 60_000))).toBe(4 * 60_000); // ours is longer
  });

  it("reaches the minute job's wait", async () => {
    const account = await imported();
    const t0 = new Date();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await runTick(db, (a: Account) => gmailForAccount(a, busyUntil(new Date(t0.getTime() + 50 * 60_000))), t0, null, {}, { ms: 10_000, concurrency: 1 });
    expect(warn).toHaveBeenCalledWith("gmail cooldown", expect.stringContaining('"minutes":50,"gmailRetryAt":"'));
    warn.mockRestore();
    expect(await longLimited(db, [account], t0)).toEqual(new Set([account.id]));
  });
});

describe("catching up after a long gap", () => {
  it("fetches at most 100 threads a run and resumes from where it stopped", async () => {
    const account = await imported();
    const n = MAX_THREADS_PER_SYNC + 50;
    const ids = Array.from({ length: n }, (_, i) => `c${i}`);
    const google = fakeGoogle(
      ids.map((id) => ({ id, messages: [fakeMessage({ id: `${id}m`, threadId: id })] })),
      { historyId: "5000", history: [{ historyId: "5000", history: ids.map((id, i) => ({ id: String(1001 + i), messages: [{ id: `${id}m`, threadId: id }] })) }] },
    );
    const r = await syncAccount(db, account, gmailForAccount(account, google.fetch));
    expect(r.threadsUpdated).toBe(MAX_THREADS_PER_SYNC);
    expect(r.historyId).toBe(String(1000 + MAX_THREADS_PER_SYNC));
  });
});

describe("Gmail push during a wait", () => {
  it("does not call Gmail", async () => {
    const account = await imported();
    await startCooldown(db, account, new Date());
    const google = fakeGoogle([]);
    const r = await handlePush(db, account.email, (a) => gmailForAccount(a, google.fetch));
    expect(r).toEqual({ synced: false, cooling: true });
    expect(google.requests).toHaveLength(0);
  });
});

describe("the notice", () => {
  it("shows only after about half an hour of refusals", async () => {
    const account = await imported();
    const t0 = new Date("2026-12-29T10:00:00Z");
    for (let i = 0; i < 4; i++) await startCooldown(db, account, t0);
    expect(await longLimited(db, [account], t0)).toEqual(new Set());
    await startCooldown(db, account, t0);
    expect(await longLimited(db, [account], t0)).toEqual(new Set([account.id]));
    expect(await longLimited(db, [account], new Date(t0.getTime() + 31 * 60_000))).toEqual(new Set()); // wait over
  });
});

describe("the allowance when the database fails", () => {
  it("lets the Gmail call through", async () => {
    const broken = { insert: () => { throw new Error("db down"); } } as unknown as Db;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(gmailBudget(broken, "u", "a", "screen")(10)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("gmail budget check failed", "Error");
    warn.mockRestore();
  });
});
