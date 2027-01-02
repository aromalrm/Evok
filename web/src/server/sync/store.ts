import "server-only";
import { and, eq, notInArray, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { messages, threads } from "@/db/schema";
import { encryptCompressedOptional, encryptOptional } from "../crypto";
import { keepsBody, keepsSearch, shortCopy } from "../retention";
import { searchText, toTsvector } from "../search/text";
import type { ParsedThread } from "./parse";

/**
 * Inserts or updates a thread and its messages. Safe to run any number of times. A message stored
 * from a headers-only fetch (D57, preview as body) gets its real body and search text when the
 * full message arrives; an update with no body never erases one.
 *
 * D75: full bodies are compressed, and kept only for recent mail; an older message keeps a short
 * text copy for its card (src/server/retention.ts). Search text is kept for 90 days.
 */
const hasBody = sql.raw("(excluded.body_text_enc is not null or excluded.body_html_enc is not null)");

export async function upsertThread(db: Db, accountId: string, t: ParsedThread, opts: { headersOnly?: boolean } = {}): Promise<string> {
  return (await storeThread(db, accountId, t, opts)).id;
}

/**
 * upsertThread, also saying whether the copy was stored. `stored: false`: Evok already holds a
 * newer version, so the copy is stale and must not be ranked or notified about either (D128).
 */
export async function storeThread(db: Db, accountId: string, t: ParsedThread, opts: { headersOnly?: boolean } = {}): Promise<{ id: string; stored: boolean }> {
  return db.transaction(async (tx) => {
    // D128: a copy read from Gmail before a newer change landed (a Done made while a sync was
    // reading) is stale: writing it would bring the email back. One lock per Gmail thread, taken
    // even before its row exists, orders this against an action or another sync on that thread.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${accountId}:${t.gmailThreadId}`}))`);
    const [held] = await tx
      .select({ id: threads.id, version: threads.gmailHistoryId })
      .from(threads)
      .where(and(eq(threads.accountId, accountId), eq(threads.gmailThreadId, t.gmailThreadId)))
      .for("update");
    if (held && held.version !== null && t.historyId !== null && t.historyId < held.version) return { id: held.id, stored: false };

    const [row] = await tx
      .insert(threads)
      .values({
        accountId,
        gmailThreadId: t.gmailThreadId,
        subject: t.subject,
        lastMessageAt: t.lastMessageAt,
        state: t.state,
        gmailHistoryId: t.historyId,
      })
      .onConflictDoUpdate({
        target: [threads.accountId, threads.gmailThreadId],
        set: {
          subject: t.subject,
          lastMessageAt: t.lastMessageAt,
          // A snoozed thread has no INBOX label in Gmail; keep it in "later" until it returns.
          state: sql`case when ${threads.state} = 'later' and excluded.state = 'done' then 'later'::thread_state else excluded.state end`,
          gmailHistoryId: sql`greatest(${threads.gmailHistoryId}, excluded.gmail_history_id)`,
        },
      })
      .returning({ id: threads.id });

    const insert = tx
      .insert(messages)
      .values(
        t.messages.map((m) => ({
          accountId,
          threadId: row.id,
          gmailMessageId: m.gmailMessageId,
          from: m.from,
          to: m.to,
          cc: m.cc,
          sentAt: m.sentAt,
          bodyTextEnc: keepsBody(m.sentAt) ? encryptCompressedOptional(m.bodyText) : encryptOptional(shortCopy(m.bodyText, m.bodyHtml)),
          bodyHtmlEnc: keepsBody(m.sentAt) ? encryptCompressedOptional(m.bodyHtml) : null,
          labels: m.labels,
          isSentByUser: m.isSentByUser,
          searchTsv: keepsSearch(m.sentAt) ? toTsvector(searchText({ ...m, subject: m.subject ?? t.subject })) : null,
        })),
      );
    // A headers-only fetch never touches a message already stored (it may hold the full body).
    if (opts.headersOnly) await insert.onConflictDoNothing({ target: [messages.accountId, messages.gmailMessageId] });
    else
      await insert.onConflictDoUpdate({
        target: [messages.accountId, messages.gmailMessageId],
        set: {
          labels: sql`excluded.labels`,
          threadId: sql`excluded.thread_id`,
          bodyTextEnc: sql`case when ${hasBody} then excluded.body_text_enc else ${messages.bodyTextEnc} end`,
          bodyHtmlEnc: sql`case when ${hasBody} then excluded.body_html_enc else ${messages.bodyHtmlEnc} end`,
          searchTsv: sql`case when ${hasBody} then excluded.search_tsv else ${messages.searchTsv} end`,
        },
      });

    // D122: a message deleted in Gmail leaves the stored copy too. A fetch returns every message
    // the thread still has, so any other row is gone; left behind, its labels would keep a thread
    // in the inbox after it was archived. Its ranking and tasks go with it (cascade).
    await tx.delete(messages).where(
      and(
        eq(messages.threadId, row.id),
        notInArray(
          messages.gmailMessageId,
          t.messages.map((m) => m.gmailMessageId),
        ),
      ),
    );

    return { id: row.id, stored: true };
  });
}
