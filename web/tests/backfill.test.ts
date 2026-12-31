import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, threads } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { decrypt } from "@/server/crypto";
import { backfillPage, BACKFILL_QUERY, deepBackfillStep, DEEP_BACKFILL_QUERY, firstScreen } from "@/server/sync/backfill";
import { decodeSnippet } from "@/server/sync/parse";
import { GoogleAuthExpiredError } from "@/server/google/oauth";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

/** Mail from a few days ago, so it is always inside the 30-day body window (fixed dates aged out). */
const HOUR = 3_600_000;
const BASE = Date.now() - 5 * 24 * HOUR;

function inbox(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    messages: [
      fakeMessage({ id: `t${i}-a`, threadId: `t${i}`, subject: `Subject ${i}`, text: `secret body ${i}`, html: `<b>${i}</b>`, at: new Date(BASE - 24 * HOUR + i * HOUR) }),
      fakeMessage({ id: `t${i}-b`, threadId: `t${i}`, labels: ["SENT"], text: "my reply", at: new Date(BASE + i * HOUR) }),
    ],
  }));
}

async function runToEnd(db: Db, accountId: string, google: ReturnType<typeof fakeGoogle>) {
  const gmail = gmailForAccount((await db.select().from(accounts).where(eq(accounts.id, accountId)))[0], google.fetch);
  let cursor: string | null = null;
  let pages = 0;
  for (;;) {
    const r = await backfillPage(db, accountId, gmail, cursor);
    pages++;
    if (r.done) return pages;
    cursor = r.nextCursor;
  }
}

describe("import after sign-in: 7 days first, then days 8-30 in the background (D56)", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });

  it("imports every page, then marks the backfill complete", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle(inbox(5), { pageSize: 2 });
    expect(await runToEnd(db, account.id, google)).toBe(3);

    expect(await db.select().from(threads)).toHaveLength(5);
    expect(await db.select().from(messages)).toHaveLength(10);
    const [acc] = await db.select().from(accounts).where(eq(accounts.id, account.id));
    expect(acc.backfillCompletedAt).not.toBeNull();

    const listCall = google.requests.find((r) => r.url.includes("/threads?"));
    expect(new URL(listCall!.url).searchParams.get("q")).toBe(BACKFILL_QUERY);
  });

  it("creates no duplicates when run twice, and picks up label changes", async () => {
    const { account } = await createUser(db, "me@example.com");
    const mail = inbox(3);
    await runToEnd(db, account.id, fakeGoogle(mail));

    mail[0].messages[0].labelIds = ["INBOX"]; // read in Gmail
    await runToEnd(db, account.id, fakeGoogle(mail));

    expect(await db.select().from(threads)).toHaveLength(3);
    expect(await db.select().from(messages)).toHaveLength(6);
    const [m] = await db.select().from(messages).where(eq(messages.gmailMessageId, "t0-a"));
    expect(m.labels).toEqual(["INBOX"]);
  });

  it("stores bodies encrypted, never as plaintext", async () => {
    const { account } = await createUser(db, "me@example.com");
    await runToEnd(db, account.id, fakeGoogle(inbox(1)));
    const [m] = await db.select().from(messages).where(eq(messages.gmailMessageId, "t0-a"));
    expect(m.bodyTextEnc).not.toContain("secret body");
    expect(decrypt(m.bodyTextEnc!)).toBe("secret body 0");
    expect(decrypt(m.bodyHtmlEnc!)).toBe("<b>0</b>");
    expect(m.isSentByUser).toBe(false);
  });

  it("only reads from Gmail: no send, modify or delete calls", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle(inbox(3));
    await runToEnd(db, account.id, google);
    const gmailCalls = google.requests.filter((r) => r.url.includes("gmail.googleapis.com"));
    expect(gmailCalls.length).toBeGreaterThan(0);
    expect(gmailCalls.every((r) => r.method === "GET")).toBe(true);
  });

  it("keeps each account's threads separate even with the same Gmail ids", async () => {
    const a = await createUser(db, "a@example.com");
    const b = await createUser(db, "b@example.com");
    await runToEnd(db, a.account.id, fakeGoogle(inbox(2)));
    await runToEnd(db, b.account.id, fakeGoogle(inbox(2)));
    expect(await db.select().from(threads).where(eq(threads.accountId, a.account.id))).toHaveLength(2);
    expect(await db.select().from(threads).where(eq(threads.accountId, b.account.id))).toHaveLength(2);
  });

  it("the quick import asks Gmail for the last 7 days only", () => {
    expect(BACKFILL_QUERY).toBe("in:inbox newer_than:7d");
    expect(DEEP_BACKFILL_QUERY).toBe("in:inbox newer_than:30d older_than:7d");
  });

  it("skips a thread that fails to load instead of failing the page", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle(inbox(2), { pageSize: 5, vanished: ["gone"] });
    const gmail = gmailForAccount(account, google.fetch);
    const r = await backfillPage(db, account.id, gmail, null);
    expect(r).toMatchObject({ threadsSynced: 2, failed: 1, done: true });
    expect(await db.select().from(threads)).toHaveLength(2);
  });

  it("still stops when the Google login has expired", async () => {
    const { account } = await createUser(db, "me@example.com");
    const expired = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as typeof fetch;
    await expect(backfillPage(db, account.id, gmailForAccount(account, expired), null)).rejects.toBeInstanceOf(GoogleAuthExpiredError);
  });

  it("the background import resumes from its cursor, then marks itself complete", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle([], { pageSize: 2, older: inbox(3) });
    const gmail = gmailForAccount(account, google.fetch);
    const load = async () => (await db.select().from(accounts).where(eq(accounts.id, account.id)))[0];

    expect(await deepBackfillStep(db, await load(), gmail)).toMatchObject({ threadsSynced: 2, done: false });
    let acc = await load();
    expect(acc.deepBackfillCursor).toBe("2");
    expect(acc.deepBackfillCompletedAt).toBeNull();

    expect(await deepBackfillStep(db, acc, gmail)).toMatchObject({ threadsSynced: 1, done: true });
    acc = await load();
    expect(acc.deepBackfillCursor).toBeNull();
    expect(acc.deepBackfillCompletedAt).not.toBeNull();
    expect(await db.select().from(threads)).toHaveLength(3);

    const lists = google.requests.filter((r) => r.url.includes("/threads?"));
    expect(lists.every((r) => new URL(r.url).searchParams.get("q") === DEEP_BACKFILL_QUERY)).toBe(true);
  });
});

describe("rate limits during the import", () => {
  it("treats Gmail's rate-limit errors as retryable, not as a bad thread", async () => {
    const { isRateLimit } = await import("@/server/sync/backfill");
    const { GoogleApiError } = await import("@/server/google/fetch");
    expect(isRateLimit(new GoogleApiError(403, "rateLimitExceeded"))).toBe(true);
    expect(isRateLimit(new GoogleApiError(403, "userRateLimitExceeded"))).toBe(true);
    expect(isRateLimit(new GoogleApiError(429, ""))).toBe(true);
    expect(isRateLimit(new GoogleApiError(403, "insufficientPermissions"))).toBe(false);
    expect(isRateLimit(new GoogleApiError(404, "notFound"))).toBe(false);
  });
});

describe("first screen: newest cards from headers only (D57)", () => {
  let db: Db;
  beforeEach(async () => {
    db = await createTestDb();
  });
  const gmailOf = (account: { id: string; refreshTokenEnc: string; userId: string }, google: ReturnType<typeof fakeGoogle>) => gmailForAccount(account, google.fetch);
  const bodyOf = async (id: string) => (await db.select().from(messages).where(eq(messages.gmailMessageId, id)))[0];

  it("stores the newest threads with Gmail's preview; the full import then fills in the bodies", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle(inbox(5), { pageSize: 10 });
    expect(await firstScreen(db, account.id, gmailOf(account, google), { limit: 3 })).toEqual({ threadsSynced: 3 });
    expect(await db.select().from(threads)).toHaveLength(3);
    let m = await bodyOf("t0-a");
    expect(decrypt(m.bodyTextEnc!)).toBe("secret body 0");
    expect(m.bodyHtmlEnc).toBeNull();

    await runToEnd(db, account.id, google);
    expect(await db.select().from(threads)).toHaveLength(5);
    m = await bodyOf("t0-a");
    expect(decrypt(m.bodyHtmlEnc!)).toBe("<b>0</b>");
  });

  it("skips threads already stored, so a full body is never replaced by a preview", async () => {
    const { account } = await createUser(db, "me@example.com");
    const google = fakeGoogle(inbox(2), { pageSize: 10 });
    await runToEnd(db, account.id, google);
    const before = google.requests.length;
    expect(await firstScreen(db, account.id, gmailOf(account, google))).toEqual({ threadsSynced: 0 });
    expect(google.requests.slice(before).filter((r) => r.url.includes("/threads/"))).toHaveLength(0);
    expect(decrypt((await bodyOf("t0-a")).bodyHtmlEnc!)).toBe("<b>0</b>");
  });

  it("a later update without a body never erases a stored body", async () => {
    const { account } = await createUser(db, "me@example.com");
    const mail = inbox(1);
    await runToEnd(db, account.id, fakeGoogle(mail));
    mail[0].messages[0].payload = { mimeType: "multipart/alternative", headers: mail[0].messages[0].payload!.headers, parts: [] };
    await runToEnd(db, account.id, fakeGoogle(mail));
    expect(decrypt((await bodyOf("t0-a")).bodyTextEnc!)).toBe("secret body 0");
  });

  it("decodes the entities Gmail escapes in previews", () => {
    expect(decodeSnippet("Tom &amp; Jerry&#39;s &quot;plan&quot; &lt;3")).toBe(`Tom & Jerry's "plan" <3`);
  });
});
