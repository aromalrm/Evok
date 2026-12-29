import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, type Account } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { clearLabelCache } from "@/server/actions";
import { rotate, runTick } from "@/server/sync/jobs";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle } from "./helpers/gmail";

let db: Db;
let google: ReturnType<typeof fakeGoogle>;

async function imported(email: string) {
  const { account } = await createUser(db, email);
  await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
}

beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
  google = fakeGoogle([]);
});

describe("rotate", () => {
  it("starts at the given position and wraps round", () => {
    expect(rotate([1, 2, 3], 0)).toEqual([1, 2, 3]);
    expect(rotate([1, 2, 3], 4)).toEqual([2, 3, 1]);
    expect(rotate([1, 2, 3], -1)).toEqual([3, 1, 2]);
    expect(rotate([], 5)).toEqual([]);
  });
});

describe("tick: accounts run side by side within a time budget", () => {
  it("syncs several accounts at once, up to the concurrency limit", async () => {
    for (const e of ["a@x.com", "b@x.com", "c@x.com", "d@x.com"]) await imported(e);
    let inFlight = 0;
    let most = 0;
    const slow = (async (input: RequestInfo | URL, init?: RequestInit) => {
      inFlight++;
      most = Math.max(most, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return google.fetch(input, init);
    }) as typeof fetch;
    const r = await runTick(db, (a: Account) => gmailForAccount(a, slow), new Date(), null, {}, { ms: 10_000, concurrency: 2 });
    expect(r.accounts).toEqual({ synced: 4, failed: 0, needsReauth: 0, cooled: 0, paced: 0 });
    expect(r.skipped).toBe(0);
    expect(most).toBe(2);
  });

  it("one failing account does not stop the others", async () => {
    await imported("good@x.com");
    await imported("bad@x.com");
    const r = await runTick(
      db,
      (a: Account) => gmailForAccount(a, a.email === "bad@x.com" ? ((async () => new Response("boom", { status: 500 })) as typeof fetch) : google.fetch),
      new Date(),
    );
    expect(r.accounts).toEqual({ synced: 1, failed: 1, needsReauth: 0, cooled: 0, paced: 0 });
  });

  it("stops starting new accounts once the time budget is used, and logs an alert", async () => {
    await imported("a@x.com");
    await imported("b@x.com");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await runTick(db, (a: Account) => gmailForAccount(a, google.fetch), new Date(), null, {}, { ms: -1, concurrency: 2 });
    expect(r.skipped).toBe(2);
    expect(r.accounts.synced).toBe(0);
    expect(log).toHaveBeenCalledWith("evok_alert tick", JSON.stringify({ failed: 0, skipped: 2, accounts: 2 }));
    log.mockRestore();
  });

  it("rotates which account goes first each minute", async () => {
    await imported("a@x.com");
    await imported("b@x.com");
    const first: string[] = [];
    const record = (at: Date) =>
      runTick(db, (a: Account) => {
        first.push(a.email);
        return gmailForAccount(a, google.fetch);
      }, at, null, {}, { ms: 10_000, concurrency: 1 });
    await record(new Date("2026-12-18T10:00:00Z"));
    await record(new Date("2026-12-18T10:01:00Z"));
    expect(first[0]).not.toBe(first[2]);
  });
});

describe("Gmail webhook answers before syncing", () => {
  it("hands the sync to after() inside a request, and logs failures by name only", async () => {
    const queued: (() => Promise<void>)[] = [];
    vi.resetModules();
    vi.doMock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => Promise<void>) => queued.push(fn) }));
    const { inBackground } = await import("@/server/background");
    let ran = false;
    await inBackground("test", async () => {
      ran = true;
    });
    expect(ran).toBe(false); // deferred until after the response
    expect(queued).toHaveLength(1);
    await queued[0]();
    expect(ran).toBe(true);

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await inBackground("push sync failed", async () => {
      throw new TypeError("secret subject line");
    });
    await queued[1]();
    expect(log).toHaveBeenCalledWith("evok_alert push sync failed", "TypeError");
    log.mockRestore();
    vi.doUnmock("next/server");
  });

  it("runs the task straight away outside a request", async () => {
    vi.resetModules();
    const { inBackground } = await import("@/server/background");
    let ran = false;
    await inBackground("test", async () => {
      ran = true;
    });
    expect(ran).toBe(true);
  });
});
