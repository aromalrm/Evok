import "server-only";
import { and, asc, desc, eq, inArray, lt, or } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, messages, threads } from "@/db/schema";
import { decrypt } from "./crypto";
import { toPreview } from "./sanitize";
import { parseAddress } from "./sync/parse";

export type FeedItem = {
  id: string;
  subject: string | null;
  from: { name: string | null; email: string | null };
  preview: string;
  lastMessageAt: string;
  messageCount: number;
  unread: boolean;
  snoozeUntil: string | null;
};

export type FeedPage = { items: FeedItem[]; nextCursor: string | null };

function encodeCursor(at: Date, id: string): string {
  return Buffer.from(`${at.toISOString()}|${id}`).toString("base64url");
}

function decodeCursor(cursor: string): { at: Date; id: string } | null {
  const [iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const at = new Date(iso);
  if (!id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { at, id };
}

/** Inbox threads for one user, newest first. M4 replaces the order with AI ranking. */
export async function getFeed(db: Db, userId: string, cursor: string | null, limit = 30): Promise<FeedPage> {
  const after = cursor ? decodeCursor(cursor) : null;
  const rows = await db
    .select({ id: threads.id, subject: threads.subject, lastMessageAt: threads.lastMessageAt, snoozeUntil: threads.snoozeUntil })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(
      and(
        eq(accounts.userId, userId),
        eq(threads.state, "inbox"),
        after
          ? or(
              lt(threads.lastMessageAt, after.at),
              and(eq(threads.lastMessageAt, after.at), lt(threads.id, after.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(threads.lastMessageAt), desc(threads.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const items = await toFeedItems(db, page);

  const last = page[page.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.lastMessageAt, last.id) : null };
}

type ThreadRow = { id: string; subject: string | null; lastMessageAt: Date; snoozeUntil: Date | null };

async function toFeedItems(db: Db, page: ThreadRow[]): Promise<FeedItem[]> {
  const ids = page.map((r) => r.id);
  const msgs = ids.length
    ? await db
        .select({
          threadId: messages.threadId,
          from: messages.from,
          labels: messages.labels,
          isSentByUser: messages.isSentByUser,
          bodyTextEnc: messages.bodyTextEnc,
          bodyHtmlEnc: messages.bodyHtmlEnc,
        })
        .from(messages)
        .where(inArray(messages.threadId, ids))
        .orderBy(desc(messages.sentAt))
    : [];

  const byThread = new Map<string, typeof msgs>();
  for (const m of msgs) byThread.set(m.threadId, [...(byThread.get(m.threadId) ?? []), m]);

  return page.map((r): FeedItem => {
    const list = byThread.get(r.id) ?? [];
    const sender = list.find((m) => !m.isSentByUser) ?? list[0];
    let preview = "";
    try {
      preview = toPreview(
        sender?.bodyTextEnc ? decrypt(sender.bodyTextEnc) : null,
        sender?.bodyHtmlEnc ? decrypt(sender.bodyHtmlEnc) : null,
      );
    } catch {
      preview = "";
    }
    return {
      id: r.id,
      subject: r.subject,
      from: parseAddress(sender?.from ?? null),
      preview,
      lastMessageAt: r.lastMessageAt.toISOString(),
      messageCount: list.length,
      unread: list.some((m) => m.labels.includes("UNREAD")),
      snoozeUntil: r.snoozeUntil?.toISOString() ?? null,
    };
  });
}

/** Snoozed threads for one user, soonest first. */
export async function getLaterList(db: Db, userId: string, limit = 200): Promise<FeedItem[]> {
  const rows = await db
    .select({ id: threads.id, subject: threads.subject, lastMessageAt: threads.lastMessageAt, snoozeUntil: threads.snoozeUntil })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .where(and(eq(accounts.userId, userId), eq(threads.state, "later")))
    .orderBy(asc(threads.snoozeUntil), desc(threads.lastMessageAt))
    .limit(limit);
  return toFeedItems(db, rows);
}
