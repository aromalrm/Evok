import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { accounts, actions, annotations, messages, threads } from "@/db/schema";
import { decrypt } from "./crypto";
import { newestMessageId } from "./ranking/rank";
import { toPreview } from "./sanitize";
import { parseAddress } from "./sync/parse";
import { UNRANKED_SCORE, type FeedItem, type FeedPage } from "@/lib/feed-types";

export type { FeedItem, FeedPage } from "@/lib/feed-types";
export { LOW_PRIORITY_BELOW, UNRANKED_SCORE } from "@/lib/feed-types";

function encodeCursor(score: number, at: Date, id: string): string {
  return Buffer.from(`${score}|${at.toISOString()}|${id}`).toString("base64url");
}

function decodeCursor(cursor: string): { score: number; at: Date; id: string } | null {
  const [scoreText, iso, id] = Buffer.from(cursor, "base64url").toString("utf8").split("|");
  const score = Number(scoreText);
  const at = new Date(iso);
  if (!Number.isInteger(score) || !id || Number.isNaN(at.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  return { score, at, id };
}

const effectiveScore = sql<number>`coalesce(${annotations.userScoreOverride}, ${annotations.score}, ${UNRANKED_SCORE})`.mapWith(Number);

const threadColumns = {
  id: threads.id,
  subject: threads.subject,
  lastMessageAt: threads.lastMessageAt,
  snoozeUntil: threads.snoozeUntil,
  score: effectiveScore,
  category: annotations.category,
  summaryEnc: annotations.summaryEnc,
  dueDate: annotations.dueDate,
  needsReply: annotations.needsReply,
  override: annotations.userScoreOverride,
  model: annotations.model,
  accountEmail: accounts.email,
};

/** Inbox threads for one user, highest ranked first, then newest (PRD F4, D6). */
export async function getFeed(db: Db, userId: string, cursor: string | null, limit = 30): Promise<FeedPage> {
  const after = cursor ? decodeCursor(cursor) : null;
  const rows = await db
    .select(threadColumns)
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .leftJoin(annotations, eq(annotations.messageId, newestMessageId(threads.id)))
    .where(
      and(
        eq(accounts.userId, userId),
        eq(threads.state, "inbox"),
        after
          ? sql`(${effectiveScore}, ${threads.lastMessageAt}, ${threads.id}) < (${after.score}, ${after.at.toISOString()}::timestamptz, ${after.id}::uuid)`
          : undefined,
      ),
    )
    .orderBy(desc(effectiveScore), desc(threads.lastMessageAt), desc(threads.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const items = await toFeedItems(db, page);

  const last = page[page.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor(last.score, last.lastMessageAt, last.id) : null };
}

type ThreadRow = {
  id: string;
  subject: string | null;
  lastMessageAt: Date;
  snoozeUntil: Date | null;
  score: number;
  category: "action" | "reply" | "fyi" | "promo" | null;
  summaryEnc: string | null;
  dueDate: string | null;
  needsReply: boolean | null;
  override: number | null;
  model: string | null;
  accountEmail: string;
};

function decryptOrNull(enc: string | null): string | null {
  if (!enc) return null;
  try {
    return decrypt(enc);
  } catch {
    return null;
  }
}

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
      lastFromYou: list[0]?.isSentByUser ?? false,
      account: r.accountEmail,
      rank:
        r.category && r.model !== "user"
          ? {
              category: r.category,
              score: r.score,
              summary: decryptOrNull(r.summaryEnc),
              dueDate: r.dueDate,
              needsReply: r.needsReply ?? false,
              corrected: r.override !== null,
            }
          : r.override !== null
            ? { category: "fyi", score: r.score, summary: null, dueDate: null, needsReply: false, corrected: true }
            : null,
    };
  });
}

/** To-do emails for one user, the ones moved there most recently first (D123). */
export async function getLaterList(db: Db, userId: string, limit = 200): Promise<FeedItem[]> {
  const addedAt = sql<Date | string | null>`(select max(${actions.createdAt}) from ${actions} where ${actions.threadId} = ${threads.id} and ${actions.type} = 'later' and ${actions.status} = 'applied')`;
  const rows = await db
    .select({ ...threadColumns, addedAt })
    .from(threads)
    .innerJoin(accounts, eq(accounts.id, threads.accountId))
    .leftJoin(annotations, eq(annotations.messageId, newestMessageId(threads.id)))
    .where(and(eq(accounts.userId, userId), eq(threads.state, "later")))
    .orderBy(sql`${addedAt} desc nulls last`, asc(threads.snoozeUntil), desc(threads.lastMessageAt))
    .limit(limit);
  const items = await toFeedItems(db, rows);
  const at = new Map(rows.map((r) => [r.id, r.addedAt ? new Date(r.addedAt).toISOString() : null]));
  return items.map((i) => ({ ...i, addedAt: at.get(i.id) ?? null }));
}
