import "server-only";
import { sql } from "drizzle-orm";
import type { Db } from "@/db";
import { messages, threads } from "@/db/schema";
import { encryptOptional } from "../crypto";
import type { ParsedThread } from "./parse";

/** Inserts or updates a thread and its messages. Safe to run any number of times. */
export async function upsertThread(db: Db, accountId: string, t: ParsedThread): Promise<string> {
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
        set: { subject: t.subject, lastMessageAt: t.lastMessageAt, state: t.state },
      })
      .returning({ id: threads.id });

    await tx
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
        })),
      )
      .onConflictDoUpdate({
        target: [messages.accountId, messages.gmailMessageId],
        set: { labels: sql`excluded.labels`, threadId: sql`excluded.thread_id` },
      });

    return row.id;
  });
}
