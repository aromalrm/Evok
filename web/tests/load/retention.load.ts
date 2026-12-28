/**
 * The daily clean-up (D75) against a real Postgres through the production driver (postgres.js).
 * The unit tests use PGlite, which accepts values the production driver rejects (a Date in raw
 * SQL broke every run in production until D78). LOAD_DATABASE_URL must point at a throwaway
 * Postgres with the migrations applied: it is wiped.
 */
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { Db } from "@/db";
import { accounts, messages, threads, users } from "@/db/schema";
import { encrypt } from "@/server/crypto";
import { enforceRetention } from "@/server/retention";

const URL_ = process.env.LOAD_DATABASE_URL;
const days = (n: number) => new Date(Date.now() - n * 86_400_000);

describe.skipIf(!URL_)("daily clean-up on real Postgres", () => {
  it("trims old full copies, drops old search data and finishes", async () => {
    const client = postgres(URL_!, { prepare: false, max: 1, onnotice: () => {} });
    const db = drizzle(client, { schema }) as unknown as Db;
    try {
      await db.execute(sql`truncate users cascade`);
      const [u] = await db.insert(users).values({ email: "ret@example.com", name: "Ret" }).returning();
      const [a] = await db.insert(accounts).values({ userId: u.id, googleSub: "ret-sub", email: "ret@example.com", refreshTokenEnc: encrypt("rt") }).returning();
      const [t] = await db.insert(threads).values({ accountId: a.id, gmailThreadId: "t1", lastMessageAt: new Date() }).returning();
      const body = encrypt("x".repeat(5000));
      await db.insert(messages).values([
        { accountId: a.id, threadId: t.id, gmailMessageId: "old", sentAt: days(40), bodyTextEnc: body, bodyHtmlEnc: body },
        { accountId: a.id, threadId: t.id, gmailMessageId: "ancient", sentAt: days(100), bodyTextEnc: body, indexedAt: null },
        { accountId: a.id, threadId: t.id, gmailMessageId: "new", sentAt: days(2), bodyTextEnc: body },
      ]);
      const out = await enforceRetention(db, new Date(), 20_000);
      expect(out.done).toBe(true);
      expect(out.trimmed).toBeGreaterThanOrEqual(1);
      expect(out.search).toBeGreaterThanOrEqual(1);
      expect(out.recompressed).toBe(1);
      const [old] = await db.select().from(messages).where(sql`${messages.gmailMessageId} = 'old'`);
      expect(old.bodyHtmlEnc).toBeNull();
    } finally {
      await client.end();
    }
  });
});
