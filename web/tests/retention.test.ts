import { beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { embeddings, messages } from "@/db/schema";
import { decrypt, encrypt, encryptCompressed, isUncompressed } from "@/server/crypto";
import { enforceRetention, SHORT_CHARS } from "@/server/retention";
import { parseThread } from "@/server/sync/parse";
import { upsertThread } from "@/server/sync/store";
import { createTestDb } from "./helpers/db";
import { createUser } from "./helpers/fixtures";
import { fakeMessage } from "./helpers/gmail";

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY);
const BIG = `<div>${"Hello there, this is a long newsletter paragraph. ".repeat(400)}</div>`;

let db: Db;
let accountId: string;

async function store(id: string, days: number, html = BIG, text = "Plain words for the card. ".repeat(100)) {
  const parsed = parseThread({ id: `t-${id}`, historyId: "1", messages: [fakeMessage({ id, threadId: `t-${id}`, html, text, at: ago(days), labels: ["INBOX"] })] })!;
  await upsertThread(db, accountId, parsed);
  const [m] = await db.select().from(messages).where(eq(messages.gmailMessageId, id));
  return m;
}

beforeEach(async () => {
  db = await createTestDb();
  accountId = (await createUser(db, "me@example.com")).account.id;
});

describe("compressed encryption (D75)", () => {
  it("round-trips, is much smaller for HTML, and still reads the old format", () => {
    const packed = encryptCompressed(BIG);
    expect(decrypt(packed)).toBe(BIG);
    expect(packed.length).toBeLessThan(encrypt(BIG).length / 5);
    expect(isUncompressed(packed)).toBe(false);
    const old = encrypt("old body");
    expect(isUncompressed(old)).toBe(true);
    expect(decrypt(old)).toBe("old body");
  });

  it("detects tampering in the compressed form", () => {
    const p = encryptCompressed("secret").split(".");
    p[3] = Buffer.from("garbage").toString("base64url");
    expect(() => decrypt(p.join("."))).toThrow();
  });
});

describe("storing mail by age (D75)", () => {
  it("keeps a full compressed copy and search text for recent mail", async () => {
    const m = await store("new", 2);
    expect(m.bodyHtmlEnc?.startsWith("v2.")).toBe(true);
    expect(decrypt(m.bodyHtmlEnc!)).toContain("long newsletter");
    expect(m.searchTsv).not.toBeNull();
  });

  it("keeps only a short text copy past 30 days, and no search text past 90", async () => {
    const mid = await store("mid", 45);
    expect(mid.bodyHtmlEnc).toBeNull();
    expect(decrypt(mid.bodyTextEnc!).length).toBeLessThanOrEqual(SHORT_CHARS);
    expect(mid.searchTsv).not.toBeNull();
    const old = await store("old", 120);
    expect(old.searchTsv).toBeNull();
    expect(decrypt(old.bodyTextEnc!)).toContain("Plain words");
  });
});

describe("daily clean-up (D75)", () => {
  it("shortens old copies, drops old search entries, recompresses recent old-format bodies", async () => {
    const recent = await store("recent", 3);
    const aging = await store("aging", 3);
    const ancient = await store("ancient", 3);
    // Pretend they were stored earlier, uncompressed, by the old code.
    await db.update(messages).set({ bodyHtmlEnc: encrypt(BIG), bodyTextEnc: encrypt("Old text body ".repeat(300)) });
    await db.update(messages).set({ sentAt: ago(40) }).where(eq(messages.id, aging.id));
    await db.update(messages).set({ sentAt: ago(100) }).where(eq(messages.id, ancient.id));
    await db.insert(embeddings).values(
      [recent, ancient].map((m) => ({ messageId: m.id, chunkIndex: 0, accountId, embedding: new Array(512).fill(0.1), model: "m" })),
    );

    const out = await enforceRetention(db, new Date(), 30_000, 1);
    expect(out).toEqual({ trimmed: 2, search: 1, vectors: 1, recompressed: 1, done: true });

    const rows = new Map((await db.select().from(messages)).map((m) => [m.id, m]));
    const r = rows.get(recent.id)!;
    expect(r.bodyHtmlEnc!.startsWith("v2.")).toBe(true);
    expect(decrypt(r.bodyHtmlEnc!)).toBe(BIG);
    for (const id of [aging.id, ancient.id]) {
      const m = rows.get(id)!;
      expect(m.bodyHtmlEnc).toBeNull();
      expect(decrypt(m.bodyTextEnc!).length).toBeLessThanOrEqual(SHORT_CHARS);
    }
    expect(rows.get(ancient.id)!.searchTsv).toBeNull();
    expect(rows.get(ancient.id)!.indexedAt).not.toBeNull();
    expect(rows.get(aging.id)!.searchTsv).not.toBeNull();
    expect((await db.select().from(embeddings)).map((e) => e.messageId)).toEqual([recent.id]);

    // A second run has nothing left to do.
    expect(await enforceRetention(db)).toEqual({ trimmed: 0, search: 0, vectors: 0, recompressed: 0, done: true });
  });

  it("stops when out of time and reports it", async () => {
    await store("a", 40);
    await db.execute(sql`update messages set body_html_enc = ${encrypt(BIG)}`);
    const out = await enforceRetention(db, new Date(), -1);
    expect(out.done).toBe(false);
  });
});
