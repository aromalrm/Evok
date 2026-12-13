import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, threads } from "@/db/schema";
import { gmailForAccount } from "@/server/accounts";
import { decrypt } from "@/server/crypto";
import { backfillPage, BACKFILL_QUERY } from "@/server/sync/backfill";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeGoogle, fakeMessage } from "./helpers/gmail";

function inbox(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${i}`,
    messages: [
      fakeMessage({ id: `t${i}-a`, threadId: `t${i}`, subject: `Subject ${i}`, text: `secret body ${i}`, html: `<b>${i}</b>`, at: new Date(Date.UTC(2026, 11, 1, i)) }),
      fakeMessage({ id: `t${i}-b`, threadId: `t${i}`, labels: ["SENT"], text: "my reply", at: new Date(Date.UTC(2026, 11, 2, i)) }),
    ],
  }));
}

async function runToEnd(db: Db, accountId: string, google: ReturnType<typeof fakeGoogle>) {
  const gmail = gmailForAccount({ id: accountId, refreshTokenEnc: (await db.select().from(accounts).where(eq(accounts.id, accountId)))[0].refreshTokenEnc }, google.fetch);
  let cursor: string | null = null;
  let pages = 0;
  for (;;) {
    const r = await backfillPage(db, accountId, gmail, cursor);
    pages++;
    if (r.done) return pages;
    cursor = r.nextCursor;
  }
}

describe("30-day backfill", () => {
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
});
