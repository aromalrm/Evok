import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, like } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, rateLimits } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { clearLabelCache } from "@/server/actions";
import { cooldownBucket, cooldownMs, startCooldown } from "@/server/sync/cooldown";
import { runTick } from "@/server/sync/jobs";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle } from "./helpers/gmail";

let db: Db;
beforeEach(async () => {
  db = await createTestDb();
  clearLabelCache();
});

describe("an inbox whose cool-down is over", () => {
  it("has its old refusals cleared by the next good tick", async () => {
    const { account } = await createUser(db, "me@example.com");
    await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date(), deepBackfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
    await db.insert(rateLimits).values({ userId: account.userId, bucket: cooldownBucket(account.id), windowStart: new Date(Date.now() - 86_400_000), count: 57 });
    const google = fakeGoogle([]);
    const r = await runTick(db, (a) => gmailForAccount(a, google.fetch, 0, "background"), new Date(), null, {}, { ms: 10_000, concurrency: 1 });
    expect(r.accounts).toMatchObject({ synced: 1, failed: 0 });
    expect(await db.select().from(rateLimits).where(like(rateLimits.bucket, "gmail_cooldown:%"))).toHaveLength(0);
  });

  it("is cleared when the inbox's Google sign-in has expired, with a warning", async () => {
    const { account } = await createUser(db, "me@example.com");
    await db.update(accounts).set({ historyId: "100", backfillCompletedAt: new Date(), deepBackfillCompletedAt: new Date() }).where(eq(accounts.id, account.id));
    await db.insert(rateLimits).values({ userId: account.userId, bucket: cooldownBucket(account.id), windowStart: new Date(Date.now() - 86_400_000), count: 53 });
    const expired = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as typeof fetch;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const r = await runTick(db, (a) => gmailForAccount(a, expired, 0, "background"), new Date(), null, {}, { ms: 10_000, concurrency: 1 });
    expect(warn).toHaveBeenCalledWith("gmail reauth needed");
    warn.mockRestore();
    expect(r.accounts).toMatchObject({ needsReauth: 1, failed: 0 });
    expect(await db.select().from(rateLimits).where(like(rateLimits.bucket, "gmail_cooldown:%"))).toHaveLength(0);
  });
});

describe("strikes", () => {
  it("start again at 2 minutes when the last cool-down ended over an hour ago", async () => {
    const { account } = await createUser(db, "me@example.com");
    const now = new Date();
    await db.insert(rateLimits).values({ userId: account.userId, bucket: cooldownBucket(account.id), windowStart: new Date(now.getTime() - 2 * 3_600_000), count: 57 });
    expect(await startCooldown(db, account, now)).toBe(cooldownMs(1));
  });

  it("keep adding up while refusals keep coming", async () => {
    const { account } = await createUser(db, "me@example.com");
    const now = new Date();
    await db.insert(rateLimits).values({ userId: account.userId, bucket: cooldownBucket(account.id), windowStart: new Date(now.getTime() - 60_000), count: 3 });
    expect(await startCooldown(db, account, now)).toBe(cooldownMs(4));
  });
});
