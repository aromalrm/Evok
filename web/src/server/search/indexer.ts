import "server-only";
import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { embeddings, messages, threads } from "@/db/schema";
import { decrypt } from "../crypto";
import { recordUsage } from "../limits";
import { searchCutoff } from "../retention";
import { chunkText, type Embedder } from "./embed";
import { searchText, toTsvector } from "./text";

const dec = (enc: string | null) => {
  if (!enc) return null;
  try {
    return decrypt(enc);
  } catch {
    return null;
  }
};

/**
 * Indexes messages for search (PRD F6): fills `search_tsv` for messages stored before M7 and
 * embeds message text with OpenAI (D55). Safe to run any number of times: a message is marked
 * `indexed_at` only after its vectors are stored. Without an embedder only `search_tsv` is filled.
 */
export async function indexPending(
  db: Db,
  account: { id: string; userId: string },
  embedder: Embedder | null,
  limit = 100,
): Promise<{ indexed: number; tokens: number }> {
  const pending = await db
    .select({
      id: messages.id,
      from: messages.from,
      to: messages.to,
      bodyTextEnc: messages.bodyTextEnc,
      bodyHtmlEnc: messages.bodyHtmlEnc,
      hasTsv: sql<boolean>`${messages.searchTsv} is not null`,
      subject: threads.subject,
    })
    .from(messages)
    .innerJoin(threads, eq(threads.id, messages.threadId))
    .where(
      and(
        eq(messages.accountId, account.id),
        isNull(messages.indexedAt),
        // Search reaches back SEARCH_DAYS (D75); older mail is not indexed.
        gte(messages.sentAt, searchCutoff()),
        // With no embedder there is nothing to do for messages that already have words indexed.
        embedder ? undefined : isNull(messages.searchTsv),
      ),
    )
    .orderBy(sql`${messages.sentAt} desc`)
    .limit(limit);
  if (pending.length === 0) return { indexed: 0, tokens: 0 };

  const docs = pending.map((m) => ({
    ...m,
    text: searchText({ subject: m.subject, from: m.from, to: m.to, bodyText: dec(m.bodyTextEnc), bodyHtml: dec(m.bodyHtmlEnc) }),
  }));

  for (const d of docs.filter((x) => !x.hasTsv)) {
    await db.update(messages).set({ searchTsv: toTsvector(d.text) }).where(eq(messages.id, d.id));
  }
  if (!embedder) return { indexed: 0, tokens: 0 };

  const chunks = docs.flatMap((d) => chunkText(d.text).map((text, chunkIndex) => ({ messageId: d.id, chunkIndex, text })));
  let tokens = 0;
  if (chunks.length > 0) {
    const out = await embedder.embed(chunks.map((c) => c.text), "document");
    tokens = out.tokens;
    await db.transaction(async (tx) => {
      await tx.delete(embeddings).where(inArray(embeddings.messageId, docs.map((d) => d.id)));
      await tx.insert(embeddings).values(
        chunks.map((c, i) => ({ messageId: c.messageId, chunkIndex: c.chunkIndex, accountId: account.id, embedding: out.vectors[i], model: embedder.model })),
      );
    });
    await recordUsage(db, account.userId, "embed", { inputTokens: tokens });
  }
  await db.update(messages).set({ indexedAt: new Date() }).where(inArray(messages.id, docs.map((d) => d.id)));
  return { indexed: docs.length, tokens };
}
