import "server-only";
import { sql } from "drizzle-orm";
import type { Db } from "@/db";
import { messages, threads } from "@/db/schema";
import { encryptOptional } from "../crypto";
import { searchText, toTsvector } from "../search/text";
import type { ParsedThread } from "./parse";

/**
 * Inserts or updates a thread and its messages. Safe to run any number of times. A message stored
 * from a headers-only fetch (D57, preview as body) gets its real body and search text when the
 * full message arrives; an update with no body never erases one.
 */
const hasBody = sql.raw("(excluded.body_text_enc is not null or excluded.body_html_enc is not null)");

export async function upsertThread(db: Db, accountId: string, t: ParsedThread, opts: { headersOnly?: boolean } = {}): Promise<string> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(threads)
      .values({
        accountId,
        gmailThreadId: t.gmailThreadId,
        subject: t.subject,
        lastMessageAt: t.lastMessageAt,
        state: t.state,
      })
      .onConflictDoUpdate({
        target: [threads.accountId, threads.gmailThreadId],
        set: {
          subject: t.subject,
          lastMessageAt: t.lastMessageAt,
          // A snoozed thread has no INBOX label in Gmail; keep it in "later" until it returns.
          state: sql`case when ${threads.state} = 'later' and excluded.state = 'done' then 'later'::thread_state else excluded.state end`,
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
          bodyTextEnc: encryptOptional(m.bodyText),
          bodyHtmlEnc: encryptOptional(m.bodyHtml),
          labels: m.labels,
          isSentByUser: m.isSentByUser,
          searchTsv: toTsvector(searchText({ ...m, subject: m.subject ?? t.subject })),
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

    return row.id;
  });
}
