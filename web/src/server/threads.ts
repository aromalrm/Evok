import "server-only";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, threads } from "@/db/schema";
import { isUuid } from "./actions";
import { decrypt } from "./crypto";
import { HttpError } from "./http";
import { sanitizeEmailHtml } from "./sanitize";
import { parseAddress } from "./sync/parse";

export type ThreadMessage = {
  id: string;
  from: { name: string | null; email: string | null };
  to: string | null;
  cc: string | null;
  sentAt: string;
  text: string | null;
  html: string | null;
  isSentByUser: boolean;
};

export type ThreadDetail = {
  id: string;
  subject: string | null;
  state: "inbox" | "done" | "later";
  snoozeUntil: string | null;
  messages: ThreadMessage[];
};

/** A full thread for its owner, with bodies decrypted and HTML sanitised. */
export async function getThreadDetail(db: Db, userId: string, threadId: string): Promise<ThreadDetail> {
  if (!isUuid(threadId)) throw new HttpError(404, "thread_not_found");
  const [thread] = await db
    .select({ id: threads.id, subject: threads.subject, state: threads.state, snoozeUntil: threads.snoozeUntil })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(and(eq(threads.id, threadId), eq(accounts.userId, userId)))
    .limit(1);
  if (!thread) throw new HttpError(404, "thread_not_found");

  const rows = await db.select().from(messages).where(eq(messages.threadId, thread.id)).orderBy(asc(messages.sentAt));
  return {
    id: thread.id,
    subject: thread.subject,
    state: thread.state,
    snoozeUntil: thread.snoozeUntil?.toISOString() ?? null,
    messages: rows.map((m) => ({
      id: m.id,
      from: parseAddress(m.from),
      to: m.to,
      cc: m.cc,
      sentAt: m.sentAt.toISOString(),
      text: m.bodyTextEnc ? decrypt(m.bodyTextEnc) : null,
      html: m.bodyHtmlEnc ? sanitizeEmailHtml(decrypt(m.bodyHtmlEnc)) : null,
      isSentByUser: m.isSentByUser,
    })),
  };
}
